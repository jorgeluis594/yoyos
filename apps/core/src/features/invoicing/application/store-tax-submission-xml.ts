import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { reconcileAmounts } from "@core/src/features/invoicing/domain/sale-document-lines";
import { recordXmlStored, type Cadence, type IssuedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { TaxTotals } from "@core/src/features/invoicing/domain/sale-document";
import { checkSignedXml, type SignedXmlRead, type XmlInvalid } from "@core/src/features/invoicing/domain/signed-xml";
import type { InvoicingLog, XmlFetchFailed } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionProvider } from "@core/src/features/invoicing/application/tax-submission-provider";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type { XmlFetchFailed };
export type XmlUnavailable = XmlFetchFailed | XmlInvalid | PersistenceUnavailable;
/** Why the step runs: issue, issue with the budget spent, a check, or a download. */
export type XmlTrigger = "issue" | "issue_budget_spent" | "send" | "check" | "download";

export type StoreTaxSubmissionXmlDeps = Readonly<{
  /** The bytes of the stored `provider.files.xml` link, read up to the limit. */
  fetchXml: TaxSubmissionProvider["fetchXml"];
  readSignedXml: (bytes: Uint8Array) => Result<SignedXmlRead, XmlInvalid>;
  findIssuerTaxId: (companyId: string) => Promise<Result<string | null, PersistenceUnavailable>>;
  /** Inserts the copy once and, only when it was inserted, records `submission`'s amounts check and `xmlStoredAt` and the document's `totals`, in one transaction, and the submission's `nextCheckAt` only while the stored submission is still issued with the same tax authority answer. */
  saveTaxSubmissionXml: (stored: Readonly<{ submission: IssuedTaxSubmission; totals: TaxTotals; xml: string; sha256: string; byteSize: number; fetchedAt: Date }>) => Promise<Result<null, PersistenceUnavailable>>;
  sha256Hex: (text: string) => string;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

/** Fetches the submission's signed XML, proves it is its own, reconciles the amounts with the signed document and stores it once. The submission's state never changes on failure. */
export async function storeTaxSubmissionXml(submission: IssuedTaxSubmission, trigger: XmlTrigger, signal: AbortSignal, deps: StoreTaxSubmissionXmlDeps): Promise<Result<IssuedTaxSubmission, XmlUnavailable>> {
  const failed = (error: XmlUnavailable, byteSize: number | null = null): Result<never, XmlUnavailable> => {
    deps.log.warn({ event: "tax_submission_xml_not_stored", companyId: submission.companyId, saleDocumentId: submission.saleDocumentId, trigger, errorCode: error.code,
      providerStatusCode: "providerStatusCode" in error ? error.providerStatusCode ?? null : null, byteSize }, "tax_submission_xml_not_stored");
    return err(error);
  };
  const link = submission.provider.files.xml;
  if (!link) return failed({ code: "XML_FETCH_FAILED", message: "The invoicing provider gave no XML link" });
  const fetched = await deps.fetchXml(submission.companyId, link, signal);
  if (!fetched.success) return failed(fetched.error);
  const read = deps.readSignedXml(fetched.data);
  if (!read.success) return failed(read.error, fetched.data.byteLength);
  const checked = checkSignedXml(read.data, submission.document);
  if (!checked.success) return failed(checked.error, read.data.byteSize);
  const { check, totals } = reconcileAmounts(submission.document.totals, read.data.amounts);
  const now = deps.clock();
  const recorded = recordXmlStored(submission, { totals, amountsCheck: check }, now, deps.cadence);
  if (!recorded.success || recorded.data.submission.status !== "issued") return failed({ code: "XML_INVALID", message: "The submission cannot take an XML" }, read.data.byteSize);
  const issued = recorded.data.submission;
  const { totals: storedTotals } = recorded.data;
  const saved = await deps.saveTaxSubmissionXml({ submission: issued, totals: storedTotals, xml: checked.data, sha256: deps.sha256Hex(checked.data), byteSize: read.data.byteSize, fetchedAt: now });
  if (!saved.success) return failed(saved.error, read.data.byteSize);
  const base = { companyId: submission.companyId, saleDocumentId: submission.saleDocumentId, series: submission.document.series, number: submission.document.number };
  if (check === "tax_adjusted") deps.log.warn({ event: "tax_submission_tax_differs", ...base, lines: null }, "tax_submission_tax_differs");
  if (check === "total_differs") deps.log.error({ event: "tax_submission_total_differs", ...base }, "tax_submission_total_differs");
  const issuerTaxId = await deps.findIssuerTaxId(submission.companyId);
  if (issuerTaxId.success && issuerTaxId.data !== null && issuerTaxId.data !== read.data.issuerTaxId) {
    deps.log.warn({ event: "tax_submission_issuer_differs", companyId: submission.companyId, saleDocumentId: submission.saleDocumentId }, "tax_submission_issuer_differs");
  }
  // The document now carries the amounts of the signed XML, as the repository wrote them.
  return ok({ ...issued, document: { ...issued.document, totals: storedTotals } });
}
