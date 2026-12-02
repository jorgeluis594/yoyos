import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ProviderToken } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import type { FileUnavailable, ProviderFileOptions, ReadableFile, XmlFetchFailed } from "@core/src/features/invoicing/application/provider-outcomes";
import { maxSignedXmlBytes } from "@core/src/features/invoicing/domain/signed-xml";

export const authRefused = (status: number) => status === 401 || status === 403;
export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export type ProviderFilesConfig = Readonly<{
  /** The origin of the provider's API: a link on another host never receives the token. */
  origin: string;
  /** Opens the company's sealed token right before the request. The clear token never leaves the adapter. */
  openToken: (companyId: string) => Promise<Result<ProviderToken, Readonly<{ code: string; message: string }>>>;
  xmlFetchTimeoutMs: number;
}>;

/** The stored `links`/`archivos` files (PDF stream, signed XML bytes), identical for every Factpro API version. */
export function createProviderFiles(config: ProviderFilesConfig) {
  const { origin } = config;
  /**
   * Opens a stored `archivos` link. A7: it is first tried without the token; a 401/403 from Factpro's own host is retried once with it.
   * The first byte must arrive within `firstByteMs`; once streaming, no pause may exceed `idleMs` (the upstream socket is aborted).
   */
  async function openFile(companyId: string, link: string, options: ProviderFileOptions): Promise<Result<ReadableFile, FileUnavailable>> {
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

  return { openFile, fetchXml };
}
