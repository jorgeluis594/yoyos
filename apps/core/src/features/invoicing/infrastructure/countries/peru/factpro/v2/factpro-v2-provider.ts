import type { TaxSnapshot, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { LookupOutcome, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionProvider } from "@core/src/features/invoicing/application/tax-submission-provider";
import { createProviderFiles } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-files";
import { transportOf, type FactproGatewayConfig } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway";
import { factproV2BodyOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-payload";
import { classifyV2Lookup, classifyV2Send, lookupStateOf, providerRecordOf, taxAuthorityStateOfResponse } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-response";

/** `now` also dates `hora_de_emision`. `probeTimeoutMs` is unused: v2 has no token check (A-v2-6). */
export type FactproV2ProviderConfig = FactproGatewayConfig;

/** SUNAT series start with B (boleta, `03`) or F (factura, `01`): the Peru module's `parseSeries` guarantees it. */
const documentTypeOf = (series: Series) => series.startsWith("F") ? "01" : "03";

/**
 * The Factpro API v2 adapter of the `TaxSubmissionProvider` port. Only v2 endpoints, on the configured base (`…/api/v2`):
 * `POST /documentos` and `POST /consulta {tipo_documento, serie, numero}`. A-v2-6: the archived v2 docs show no token check, so a refused token
 * is only a 401/403 on `/documentos`. Never throws; the payload and the answer's body are never logged.
 */
export function createFactproV2Provider(config: FactproV2ProviderConfig): TaxSubmissionProvider {
  const base = config.baseUrl.replace(/\/+$/, "");
  const origin = new URL(base).origin;
  const clock = config.now ?? Date.now;
  const files = createProviderFiles({ origin, openToken: config.openToken, xmlFetchTimeoutMs: config.xmlFetchTimeoutMs });

  async function send(companyId: string, document: TaxSnapshot, signal: AbortSignal): Promise<SendOutcome> {
    const token = await config.openToken(companyId);
    if (!token.success) {
      config.log.error({ event: "invoicing_token_unreadable", companyId, saleDocumentId: null, errorCode: token.error.code }, "invoicing_token_unreadable");
      return { outcome: "not_reached", stage: "unreadable_token" };
    }
    const startedAt = clock();
    const transport = await transportOf(`${base}/documentos`, { method: "POST", token: token.data, body: factproV2BodyOf(document, new Date(startedAt)), signal });
    const providerDurationMs = clock() - startedAt;
    const classified = classifyV2Send(transport, { series: document.series, number: document.number });
    const providerStatusCode = transport.kind === "http" ? transport.status : null;
    switch (classified.outcome) {
      case "issued": {
        const provider = providerRecordOf(classified.answer, origin, `${document.series}-${document.number}`);
        const state = taxAuthorityStateOfResponse(classified.answer.response);
        if (state.kind === "rejected") return { outcome: "rejected", reason: "tax_authority_rejected", providerMessage: state.description || null, provider, providerStatusCode };
        if (state.kind === "unknown") {
          config.log.warn({ event: "tax_submission_tax_authority_unknown_state", companyId, saleDocumentId: null, taxAuthorityCode: state.code }, "tax_submission_tax_authority_unknown_state");
          return { outcome: "issued", provider, taxAuthority: state.fallback, providerDurationMs };
        }
        return { outcome: "issued", provider, taxAuthority: state.answer, providerDurationMs };
      }
      case "rejected": return { outcome: "rejected", reason: classified.reason, providerMessage: classified.providerMessage, provider: null, providerStatusCode };
      case "token_refused": return { outcome: "token_refused", probe: "status_code" };
      case "not_reached": return { outcome: "not_reached", stage: "connection" };
      case "unknown":
        if (classified.stage === "number_mismatch") config.log.error({ event: "tax_submission_number_mismatch", companyId, saleDocumentId: null, series: document.series, number: document.number }, "tax_submission_number_mismatch");
        return { outcome: "unknown", stage: classified.stage, providerStatusCode };
    }
  }

  async function lookup(companyId: string, submission: Readonly<{ series: Series; number: DocumentNumber }>, signal: AbortSignal): Promise<LookupOutcome> {
    const token = await config.openToken(companyId);
    if (!token.success) {
      config.log.error({ event: "invoicing_token_unreadable", companyId, saleDocumentId: null, errorCode: token.error.code }, "invoicing_token_unreadable");
      return { outcome: "unknown", stage: "token_unreadable", providerStatusCode: null };
    }
    const transport = await transportOf(`${base}/consulta`, { method: "POST", token: token.data, body: { tipo_documento: documentTypeOf(submission.series), serie: submission.series, numero: submission.number }, signal });
    const classified = classifyV2Lookup(transport, submission);
    const providerStatusCode = transport.kind === "http" ? transport.status : null;
    switch (classified.outcome) {
      case "found": {
        return { outcome: "found", provider: providerRecordOf(classified.answer, origin, `${submission.series}-${submission.number}`), taxAuthority: lookupStateOf(classified.answer) };
      }
      case "not_found": return { outcome: "not_found" };
      case "unknown":
        if (classified.stage === "number_mismatch") config.log.error({ event: "tax_submission_number_mismatch", companyId, saleDocumentId: null, series: submission.series, number: submission.number }, "tax_submission_number_mismatch");
        return { outcome: "unknown", stage: classified.stage, providerStatusCode };
    }
  }

  return { send, lookup, openFile: files.openFile, fetchXml: files.fetchXml };
}
