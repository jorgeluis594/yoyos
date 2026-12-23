import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { IssuedTaxSubmission, TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { TaxSnapshot, SaleDocumentId, TaxTotals } from "@core/src/features/invoicing/domain/sale-document";
import type { FileUnavailable, InvoicingLog, ReadableFile } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionProvider } from "@core/src/features/invoicing/application/tax-submission-provider";

export type { FileUnavailable, ReadableFile };
import type { SalesNote, SalesNoteSnapshot } from "@core/src/features/invoicing/domain/sales-note";
import type { TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-tax-submission-xml";

export type DownloadSaleDocumentFileInput = Readonly<{ orderId: OrderId; saleDocumentId: SaleDocumentId; file: "pdf" | "xml" }>;
export type DownloadedFile =
  | Readonly<{ kind: "xml"; filename: string; body: string }>
  | Readonly<{ kind: "pdf"; filename: string; body: ReadableStream<Uint8Array> | Uint8Array; contentType: string }>;
export type DownloadSaleDocumentFileError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | FileUnavailable
  | Readonly<{ code: "SALE_DOCUMENT_NOT_FOUND"; message: string }> | Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>;

/** Draws Yoyos's own PDF of a stored document, in the company's country. `stamp` is the provider's hash when the submission has one. */
export type DrawSaleDocumentPdf = (input: Readonly<{ document: TaxSnapshot; totals: TaxTotals; stamp: Readonly<{ hash: string }> | null }>)
  => Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>>;

/** Draws Yoyos's own PDF of a stored nota de venta, in the company's country: never a tax breakdown, QR or hash. */
export type DrawSalesNotePdf = (input: Readonly<{ note: SalesNoteSnapshot }>) => Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>>;

export type DownloadSaleDocumentFileDeps = Readonly<{
  countryOf: (country: string) => unknown;
  /** The nota de venta of the order with this id, or `null` when the id is another kind of document, of another order or of another company. */
  findSalesNote: (saleDocumentId: SaleDocumentId, orderId: OrderId) => Promise<Result<SalesNote | null, PersistenceUnavailable | InvalidStoredData>>;
  drawSalesNotePdf: DrawSalesNotePdf;
  findTaxSubmission: (saleDocumentId: SaleDocumentId) => Promise<Result<TaxSubmissionWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  findTaxSubmissionXml: (saleDocumentId: SaleDocumentId) => Promise<Result<string | null, PersistenceUnavailable>>;
  storeTaxSubmissionXml: (submission: IssuedTaxSubmission, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedTaxSubmission, XmlUnavailable>>;
  /** Streams a stored provider link: the first byte within `firstByteMs`, then no pause longer than `idleMs`. */
  fetchProviderFile: TaxSubmissionProvider["openFile"];
  drawSaleDocumentPdf: DrawSaleDocumentPdf;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ xmlFetchTimeoutMs: number; pdfFirstByteTimeoutMs: number; pdfIdleTimeoutMs: number }>;
  log: InvoicingLog;
}>;

/** The stamp is the provider's hash once it answered: issued, or rejected after it was issued. */
export const stampOf = (submission: TaxSubmission): Readonly<{ hash: string }> | null =>
  submission.status === "issued" || (submission.status === "rejected" && submission.provider) ? { hash: submission.provider!.hash } : null;

const unavailable = (stage: FileUnavailable["stage"], message: string): FileUnavailable => ({ code: "FILE_UNAVAILABLE", message, stage, providerStatusCode: null });

/** The XML comes from Yoyos's own copy, fetched and stored on demand while missing. The PDF is drawn from the stored document (`own`), or streamed from the provider for documents issued before Yoyos drew them. */
export async function downloadSaleDocumentFile(input: DownloadSaleDocumentFileInput, access: SellerAccess, deps: DownloadSaleDocumentFileDeps): Promise<Result<DownloadedFile, DownloadSaleDocumentFileError>> {
  if (!deps.countryOf(access.country)) return err(invoicingUnavailable());
  const found = await deps.findTaxSubmission(input.saleDocumentId);
  if (!found.success) return found;
  // Only a nota de venta has no submission, and it has no XML: the PDF is its only file.
  if (!found.data && input.file === "pdf") return downloadSalesNotePdf(input, access, deps);
  // A submission of another order or company is "not found", never a hint that it exists.
  if (!found.data || found.data.submission.document.orderId !== input.orderId) return err({ code: "SALE_DOCUMENT_NOT_FOUND", message: "TaxSubmission not found" });
  const { submission, document } = found.data;
  const filename = `${submission.document.series}-${submission.document.number}.${input.file}`;
  const failed = (error: FileUnavailable): Result<never, FileUnavailable> => {
    deps.log.warn({ event: "tax_submission_file_failed", companyId: access.companyId, saleDocumentId: submission.saleDocumentId, file: input.file, providerStatusCode: error.providerStatusCode, stage: error.stage }, "tax_submission_file_failed");
    return err(error);
  };

  if (input.file === "xml") {
    let xml = await deps.findTaxSubmissionXml(submission.saleDocumentId);
    if (!xml.success) return xml;
    if (xml.data === null && submission.status === "issued") {
      const stored = await deps.storeTaxSubmissionXml(submission, "download", deps.signalAfter(deps.limits.xmlFetchTimeoutMs));
      if (stored.success) xml = await deps.findTaxSubmissionXml(submission.saleDocumentId);
      if (!xml.success) return xml;
    }
    return xml.data === null ? failed(unavailable("unreachable", "The XML is not available")) : ok({ kind: "xml", filename, body: xml.data });
  }

  if (submission.document.pdfSource === "own") {
    const drawn = await deps.drawSaleDocumentPdf({ document, totals: submission.document.totals, stamp: stampOf(submission) });
    if (!drawn.success) {
      deps.log.error({ event: "sale_document_pdf_failed", companyId: access.companyId, saleDocumentId: submission.saleDocumentId, kind: submission.document.kind, errorCode: drawn.error.code, reason: drawn.error.message }, "sale_document_pdf_failed");
      return drawn;
    }
    return ok({ kind: "pdf", filename, body: drawn.data, contentType: "application/pdf" });
  }

  const link = submission.status === "issued" ? submission.provider.files.pdf : null;
  if (!link) return failed(unavailable("not_issued", "The submission has no PDF"));
  const file = await deps.fetchProviderFile(access.companyId, link, { firstByteMs: deps.limits.pdfFirstByteTimeoutMs, idleMs: deps.limits.pdfIdleTimeoutMs });
  if (!file.success) return failed(file.error);
  return ok({ kind: "pdf", filename, body: file.data.body, contentType: file.data.contentType ?? "application/pdf" });
}

/** The PDF of a nota de venta, drawn from its frozen copy on every download. Works on a cancelled order. */
async function downloadSalesNotePdf(input: DownloadSaleDocumentFileInput, access: SellerAccess, deps: DownloadSaleDocumentFileDeps): Promise<Result<DownloadedFile, DownloadSaleDocumentFileError>> {
  const found = await deps.findSalesNote(input.saleDocumentId, input.orderId);
  if (!found.success) return found;
  if (!found.data) return err({ code: "SALE_DOCUMENT_NOT_FOUND", message: "Sale document not found" });
  const { snapshot } = found.data;
  const drawn = await deps.drawSalesNotePdf({ note: snapshot });
  if (!drawn.success) {
    deps.log.error({ event: "sale_document_pdf_failed", companyId: access.companyId, saleDocumentId: found.data.id, kind: "sales_note", errorCode: drawn.error.code, reason: drawn.error.message }, "sale_document_pdf_failed");
    return drawn;
  }
  return ok({ kind: "pdf", filename: `${snapshot.series}-${snapshot.number}.pdf`, body: drawn.data, contentType: "application/pdf" });
}
