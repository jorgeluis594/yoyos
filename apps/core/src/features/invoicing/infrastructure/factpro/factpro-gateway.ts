import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { sunatStateOf } from "@core/src/features/invoicing/domain/peru/sunat-state";
import type { ProviderToken } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import type { ReceiptDocument } from "@core/src/features/invoicing/domain/receipt";
import type { FileUnavailable, ReadableFile } from "@core/src/features/invoicing/application/download-receipt-file";
import type { InvoicingLog, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { XmlFetchFailed } from "@core/src/features/invoicing/application/store-receipt-xml";
import { maxSignedXmlBytes } from "@core/src/features/invoicing/domain/signed-xml";
import { factproBodyOf } from "@core/src/features/invoicing/infrastructure/factpro/factpro-payload";
import { classifySend, sendNeedsProbe, type EmpresasProbe, type FactproTransport } from "@core/src/features/invoicing/infrastructure/factpro/factpro-response";

export type FactproGatewayConfig = Readonly<{
  /** `https://api.factpro.la/api/v3`: the gateway adds `/documentos`, `/consulta` and `/empresas`. */
  baseUrl: string;
  /** Opens the company's sealed token right before the request. The clear token never leaves this adapter. */
  openToken: (companyId: string) => Promise<Result<ProviderToken, Readonly<{ code: string; message: string }>>>;
  probeTimeoutMs: number;
  xmlFetchTimeoutMs: number;
  log: InvoicingLog;
  now?: () => number;
}>;

/** Node error codes of a request that never reached Factpro: nothing was written. */
const beforeWriteCodes = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"]);

function errorCodeOf(cause: unknown): string {
  const read = (value: unknown) => typeof value === "object" && value !== null && "code" in value && typeof value.code === "string" ? value.code : null;
  return read(cause) ?? read((cause as { cause?: unknown } | null)?.cause) ?? "UNKNOWN";
}

const authRefused = (status: number) => status === 401 || status === 403;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** The adapter's only network call: never throws, every failure is data. */
export async function transportOf(url: string, init: Readonly<{ method: "GET" | "POST"; token: string; body?: unknown; signal: AbortSignal }>): Promise<FactproTransport> {
  try {
    const response = await fetch(url, { method: init.method, signal: init.signal, redirect: "error",
      headers: { ...bearer(init.token), accept: "application/json", ...init.body === undefined ? {} : { "content-type": "application/json" } },
      ...init.body === undefined ? {} : { body: JSON.stringify(init.body) } });
    return { kind: "http", status: response.status, body: await response.text() };
  } catch (cause) {
    if (init.signal.aborted) return { kind: "timeout" };
    const code = errorCodeOf(cause);
    return { kind: "network_error", code, beforeWrite: beforeWriteCodes.has(code) };
  }
}

export function createFactproGateway(config: FactproGatewayConfig) {
  const base = config.baseUrl.replace(/\/+$/, "");
  const origin = new URL(base).origin;
  const clock = config.now ?? Date.now;

  async function probeEmpresas(token: string, signal: AbortSignal): Promise<EmpresasProbe> {
    const transport = await transportOf(`${base}/empresas`, { method: "GET", token, signal: AbortSignal.any([signal, AbortSignal.timeout(config.probeTimeoutMs)]) });
    if (transport.kind !== "http") return "unreachable";
    if (authRefused(transport.status)) return "auth_failed";
    return transport.status >= 200 && transport.status < 300 ? "authenticated" : "unreachable";
  }

  /** `POST /documentos`: every answer is an outcome. The payload and the answer's body are never logged. */
  async function send(companyId: string, document: ReceiptDocument, signal: AbortSignal): Promise<SendOutcome> {
    const token = await config.openToken(companyId);
    if (!token.success) {
      config.log.error({ event: "invoicing_token_unreadable", companyId, receiptId: null, errorCode: token.error.code }, "invoicing_token_unreadable");
      return { outcome: "not_reached", stage: "unreadable_token" };
    }
    const startedAt = clock();
    const transport = await transportOf(`${base}/documentos`, { method: "POST", token: token.data, body: factproBodyOf(document), signal });
    const providerDurationMs = clock() - startedAt;
    const probe = sendNeedsProbe(transport) ? await probeEmpresas(token.data, signal) : null;
    const classified = classifySend(transport, { series: document.series, number: document.number }, probe);
    const providerStatusCode = transport.kind === "http" ? transport.status : null;
    switch (classified.outcome) {
      case "issued": {
        const state = sunatStateOf(classified.tipoEstado, classified.description);
        if (state.kind === "rejected") return { outcome: "rejected", reason: "sunat_rejected", providerMessage: state.description || null, provider: classified.provider, providerStatusCode };
        if (state.kind === "unknown") {
          config.log.warn({ event: "electronic_receipt_sunat_unknown_state", companyId, receiptId: null, sunatCode: classified.tipoEstado }, "electronic_receipt_sunat_unknown_state");
          return { outcome: "issued", provider: classified.provider, sunat: { kind: "pending", code: "19", description: classified.description }, providerDurationMs };
        }
        return { outcome: "issued", provider: classified.provider, sunat: state.answer, providerDurationMs };
      }
      case "rejected": return { outcome: "rejected", reason: classified.reason, providerMessage: classified.providerMessage, provider: null, providerStatusCode };
      case "token_refused": return { outcome: "token_refused", probe: transport.kind === "http" && authRefused(transport.status) ? "status_code" : "empresas" };
      case "not_reached": return { outcome: "not_reached", stage: "connection" };
      case "unknown":
        if (classified.stage === "number_mismatch") config.log.error({ event: "electronic_receipt_number_mismatch", companyId, receiptId: null, series: document.series, number: document.number }, "electronic_receipt_number_mismatch");
        return { outcome: "unknown", stage: classified.stage, providerStatusCode };
    }
  }

  /**
   * Opens a stored `archivos` link. A7: it is first tried without the token; a 401/403 from Factpro's own host is retried once with it.
   * The first byte must arrive within `firstByteMs`; once streaming, no pause may exceed `idleMs` (the upstream socket is aborted).
   */
  async function openFile(companyId: string, link: string, options: Readonly<{ firstByteMs: number; idleMs: number; signal?: AbortSignal }>): Promise<Result<ReadableFile, FileUnavailable>> {
    const fail = (stage: FileUnavailable["stage"], providerStatusCode: number | null = null): Result<never, FileUnavailable> =>
      err({ code: "FILE_UNAVAILABLE", message: "The file is not available", stage, providerStatusCode });
    let url: URL;
    try { url = new URL(link); } catch { return fail("unreachable"); }
    if (url.protocol !== "https:" && url.protocol !== "http:") return fail("unreachable");
    const attempt = async (token: string | null) => {
      const controller = new AbortController();
      const stop = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
      let timer = setTimeout(() => controller.abort(), options.firstByteMs);
      try {
        const response = await fetch(url, { signal: stop, redirect: "error", headers: token ? bearer(token) : {} });
        if (!response.ok || !response.body) { await response.body?.cancel().catch(() => undefined); clearTimeout(timer); return { kind: "status" as const, status: response.status }; }
        const reader = response.body.getReader();
        const first = await reader.read();
        clearTimeout(timer);
        const body = new ReadableStream<Uint8Array>({
          start(stream) { if (first.value) stream.enqueue(first.value); if (first.done) stream.close(); },
          async pull(stream) {
            timer = setTimeout(() => controller.abort(), options.idleMs);
            try {
              const next = await reader.read();
              clearTimeout(timer);
              if (next.done) stream.close(); else stream.enqueue(next.value);
            } catch (cause) { clearTimeout(timer); stream.error(cause); }
          },
          cancel() { clearTimeout(timer); controller.abort(); },
        });
        return { kind: "open" as const, file: { body, contentType: response.headers.get("content-type") } };
      } catch {
        clearTimeout(timer);
        return { kind: stop.aborted ? "timeout" as const : "unreachable" as const };
      }
    };
    let result = await attempt(null);
    if (result.kind === "status" && authRefused(result.status) && url.origin === origin) {
      const token = await config.openToken(companyId);
      if (token.success) result = await attempt(token.data);
    }
    switch (result.kind) {
      case "open": return ok(result.file);
      case "status": return fail("status", result.status);
      case "timeout": return fail("first_byte_timeout");
      case "unreachable": return fail("unreachable");
    }
  }

  /** The signed XML's bytes, read up to the limit plus one byte so an oversize body is recognized without being held. */
  async function fetchXml(companyId: string, link: string, signal: AbortSignal): Promise<Result<Uint8Array, XmlFetchFailed>> {
    const failed = (providerStatusCode?: number): Result<never, XmlFetchFailed> => err({ code: "XML_FETCH_FAILED", message: "The XML could not be fetched", ...providerStatusCode === undefined ? {} : { providerStatusCode } });
    const file = await openFile(companyId, link, { firstByteMs: config.xmlFetchTimeoutMs, idleMs: config.xmlFetchTimeoutMs, signal });
    if (!file.success) return failed(file.error.providerStatusCode ?? undefined);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = file.data.body.getReader();
    try {
      while (size <= maxSignedXmlBytes) {
        const next = await reader.read();
        if (next.done) break;
        chunks.push(next.value);
        size += next.value.byteLength;
      }
    } catch { return failed(); }
    finally { await reader.cancel().catch(() => undefined); }
    return ok(Buffer.concat(chunks));
  }

  return { send, openFile, fetchXml, probeEmpresas };
}
export type FactproGateway = ReturnType<typeof createFactproGateway>;
