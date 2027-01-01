import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import { isSendGivenUp, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { problemOf, type TaxDocumentProblemCause } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { CheckSummary, CheckTaxSubmissionError } from "@core/src/features/invoicing/application/check-tax-submission";
import type { InvalidStoredData, InvoicingUnavailable, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type CheckTaxDocumentInput = Readonly<{ companyId: CompanyId; series: Series; number: DocumentNumber }>;

/** A document of the company with that number: its submission, or a document that has none to check (a sales note). */
export type NumberedDocument = Readonly<{ kind: "not_checkable"; saleDocumentId: SaleDocumentId } | { kind: "submission"; submission: TaxSubmission }>;

type Named = Readonly<{ saleDocumentId: SaleDocumentId; kind: TaxDocumentKind; series: Series; number: DocumentNumber }>;
export type CheckedTaxDocument = Named & Readonly<{ outcome: "issued" | "requeued" | "unchanged" | "voided" } | { outcome: "rejected"; reason: TaxDocumentProblemCause["reason"] }>;

type Misconfigured = Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
type Refusal<C extends string> = Readonly<{ code: C; message: string }>;
export type CheckTaxDocumentErrorCode =
  | "DOCUMENT_NOT_FOUND" | "SEND_STOPPED" | "NOT_CHECKABLE" | "CHECK_IN_PROGRESS" | "INVOICING_UNAVAILABLE" | "INVOICING_MISCONFIGURED" | "INVALID_STORED_DATA" | "PERSISTENCE_UNAVAILABLE";
/** `saleDocumentId` is null when no document was read. */
export type CheckTaxDocumentError = Refusal<CheckTaxDocumentErrorCode> & Readonly<{ saleDocumentId: SaleDocumentId | null }>;

export type CheckTaxDocumentDeps = Readonly<{
  findCompany: (companyId: CompanyId) => Promise<Result<Readonly<{ country: string }> | null, PersistenceUnavailable | InvalidStoredData>>;
  findSubmissionByNumber: (companyId: CompanyId, series: Series, number: DocumentNumber) => Promise<Result<NumberedDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  /** The manual check, the same as the one a seller asks for. */
  checkSubmission: (target: Readonly<{ companyId: CompanyId; country: string; saleDocumentId: SaleDocumentId; orderId: OrderId; recheckAccepted: boolean }>) =>
    Promise<Result<CheckSummary, CheckTaxSubmissionError | InvoicingUnavailable | Misconfigured>>;
}>;

const messages: Readonly<Record<CheckTaxDocumentErrorCode, string>> = {
  DOCUMENT_NOT_FOUND: "The company has no document with that number",
  SEND_STOPPED: "The sends of this document were given up",
  NOT_CHECKABLE: "The document has nothing to check",
  CHECK_IN_PROGRESS: "Another check of this submission is running",
  INVOICING_UNAVAILABLE: "Electronic invoicing is not available for this company",
  INVOICING_MISCONFIGURED: "Electronic invoicing is not configured",
  INVALID_STORED_DATA: "The stored data cannot be read",
  PERSISTENCE_UNAVAILABLE: "Unable to check the document",
};
const refuse = (code: CheckTaxDocumentErrorCode, saleDocumentId: SaleDocumentId | null = null): Result<never, CheckTaxDocumentError> => err({ code, message: messages[code], saleDocumentId });

/**
 * Checks one document again by its number. A given-up send is refused before anything is claimed or written, so nothing here ever sends it, and only
 * a document in doubt, with stopped checks or accepted (it may have been voided by hand) is looked up.
 */
export async function checkTaxDocument(input: CheckTaxDocumentInput, deps: CheckTaxDocumentDeps): Promise<Result<CheckedTaxDocument, CheckTaxDocumentError>> {
  const company = await deps.findCompany(input.companyId);
  if (!company.success) return refuse(company.error.code);
  if (!company.data) return refuse("DOCUMENT_NOT_FOUND");
  const found = await deps.findSubmissionByNumber(input.companyId, input.series, input.number);
  if (!found.success) return refuse(found.error.code);
  if (!found.data) return refuse("DOCUMENT_NOT_FOUND");
  if (found.data.kind === "not_checkable") return refuse("NOT_CHECKABLE", found.data.saleDocumentId);

  const { submission } = found.data;
  const id = submission.saleDocumentId;
  if (isSendGivenUp(submission)) return refuse("SEND_STOPPED", id);
  const accepted = submission.status === "issued" && submission.taxAuthority.kind === "accepted";
  if (!accepted && submission.status !== "unconfirmed" && problemOf(submission)?.kind !== "checks_stopped") return refuse("NOT_CHECKABLE", id);

  const named: Named = { saleDocumentId: id, kind: submission.document.kind, series: submission.document.series, number: submission.document.number };
  const checked = await deps.checkSubmission({ companyId: input.companyId, country: company.data.country, saleDocumentId: id, orderId: submission.document.orderId, recheckAccepted: true });
  if (!checked.success) {
    switch (checked.error.code) {
      case "CHECK_INCONCLUSIVE": return ok({ ...named, outcome: "unchanged" });
      case "NOTHING_TO_CHECK": return refuse("NOT_CHECKABLE", id);
      case "SALE_DOCUMENT_NOT_FOUND": return refuse("DOCUMENT_NOT_FOUND", id);
      default: return refuse(checked.error.code, id);
    }
  }
  const after = checked.data.submission;
  if (after.status === "rejected") return ok({ ...named, outcome: "rejected", reason: problemOf(after)!.reason });
  if (after.status === "queued") return isSendGivenUp(after) ? refuse("SEND_STOPPED", id) : ok({ ...named, outcome: "requeued" });
  if (after.status === "issued" && after.taxAuthority.kind === "voided") return ok({ ...named, outcome: "voided" });
  return ok({ ...named, outcome: after.status === "unconfirmed" || problemOf(after) ? "unchanged" : "issued" });
}
