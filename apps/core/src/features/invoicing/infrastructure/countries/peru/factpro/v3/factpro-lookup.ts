import type { Result } from "@shared/result";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingLog, LookupOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import { transportOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway";
import { taxAuthorityStateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/factpro-state";
import { classifyLookup } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-response";

export type FactproLookupConfig = Readonly<{
  /** `https://api.factpro.la/api/v3`: the lookup adds `/consulta`. */
  baseUrl: string;
  /** Opens the company's sealed token right before the request. The clear token never leaves this adapter. */
  openToken: (companyId: string) => Promise<Result<ProviderToken, Readonly<{ code: string; message: string }>>>;
  log: InvoicingLog;
}>;

/** `POST /consulta { serie, numero }`: every answer is an outcome and the body is never logged. The identity rule (A1) is the issue's. */
export function createFactproLookup(config: FactproLookupConfig) {
  const base = config.baseUrl.replace(/\/+$/, "");
  return async function lookupTaxSubmission(companyId: string, submission: Readonly<{ series: Series; number: DocumentNumber }>, signal: AbortSignal): Promise<LookupOutcome> {
    const token = await config.openToken(companyId);
    if (!token.success) {
      config.log.error({ event: "invoicing_token_unreadable", companyId, saleDocumentId: null, errorCode: token.error.code }, "invoicing_token_unreadable");
      return { outcome: "unknown", stage: "token_unreadable", providerStatusCode: null };
    }
    const transport = await transportOf(`${base}/consulta`, { method: "POST", token: token.data, body: { serie: submission.series, numero: submission.number }, signal });
    const classified = classifyLookup(transport, submission);
    const providerStatusCode = transport.kind === "http" ? transport.status : null;
    switch (classified.outcome) {
      case "found": return { outcome: "found", provider: classified.provider, taxAuthority: taxAuthorityStateOf(classified.tipoEstado, classified.description) };
      case "not_found": return { outcome: "not_found" };
      case "unknown":
        if (classified.stage === "number_mismatch") {
          config.log.error({ event: "tax_submission_number_mismatch", companyId, saleDocumentId: null, series: submission.series, number: submission.number }, "tax_submission_number_mismatch");
        }
        return { outcome: "unknown", stage: classified.stage, providerStatusCode };
    }
  };
}
export type FactproLookup = ReturnType<typeof createFactproLookup>;
