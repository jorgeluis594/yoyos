import type { Result } from "@shared/result";
import { taxAuthorityStateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/factpro-state";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { ReceiptDocument } from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import { authRefused, bearer, createProviderFiles } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-files";
import { factproBodyOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-payload";
import { classifySend, sendNeedsProbe, type EmpresasProbe, type FactproTransport } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-response";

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


/** The adapter's only network call: never throws, every failure is data. */
export async function transportOf(url: string, init: Readonly<{ method: "GET" | "POST" | "PUT"; token: string; body?: unknown; signal: AbortSignal }>): Promise<FactproTransport> {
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
        const state = taxAuthorityStateOf(classified.tipoEstado, classified.description);
        if (state.kind === "rejected") return { outcome: "rejected", reason: "tax_authority_rejected", providerMessage: state.description || null, provider: classified.provider, providerStatusCode };
        if (state.kind === "unknown") {
          config.log.warn({ event: "electronic_receipt_tax_authority_unknown_state", companyId, receiptId: null, taxAuthorityCode: state.code }, "electronic_receipt_tax_authority_unknown_state");
          return { outcome: "issued", provider: classified.provider, taxAuthority: state.fallback, providerDurationMs };
        }
        return { outcome: "issued", provider: classified.provider, taxAuthority: state.answer, providerDurationMs };
      }
      case "rejected": return { outcome: "rejected", reason: classified.reason, providerMessage: classified.providerMessage, provider: null, providerStatusCode };
      case "token_refused": return { outcome: "token_refused", probe: transport.kind === "http" && authRefused(transport.status) ? "status_code" : "account_check" };
      case "not_reached": return { outcome: "not_reached", stage: "connection" };
      case "unknown":
        if (classified.stage === "number_mismatch") config.log.error({ event: "electronic_receipt_number_mismatch", companyId, receiptId: null, series: document.series, number: document.number }, "electronic_receipt_number_mismatch");
        return { outcome: "unknown", stage: classified.stage, providerStatusCode };
    }
  }

  const { openFile, fetchXml } = createProviderFiles({ origin, openToken: config.openToken, xmlFetchTimeoutMs: config.xmlFetchTimeoutMs });

  return { send, openFile, fetchXml, probeEmpresas };
}
export type FactproGateway = ReturnType<typeof createFactproGateway>;
