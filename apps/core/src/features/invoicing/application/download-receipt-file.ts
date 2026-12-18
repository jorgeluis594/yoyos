import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { IssuedReceipt, ReceiptDocument, ReceiptId, ReceiptTotals } from "@core/src/features/invoicing/domain/receipt";
import type { FileUnavailable, InvoicingLog, ReadableFile } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";

export type { FileUnavailable, ReadableFile };
import type { ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-receipt-xml";

export type DownloadReceiptFileInput = Readonly<{ orderId: OrderId; receiptId: ReceiptId; file: "pdf" | "xml" }>;
export type DownloadedFile =
  | Readonly<{ kind: "xml"; filename: string; body: string }>
  | Readonly<{ kind: "pdf"; filename: string; body: ReadableStream<Uint8Array> | Uint8Array; contentType: string }>;
export type DownloadReceiptFileError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | FileUnavailable
  | Readonly<{ code: "RECEIPT_NOT_FOUND"; message: string }> | Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>;

/** Draws Yoyos's own PDF of a stored document, in the company's country. `stamp` is the provider's hash when the receipt has one. */
export type DrawReceiptPdf = (input: Readonly<{ document: ReceiptDocument; totals: ReceiptTotals; stamp: Readonly<{ hash: string }> | null }>)
  => Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>>;

export type DownloadReceiptFileDeps = Readonly<{
  countryOf: (country: string) => unknown;
  findReceipt: (receiptId: ReceiptId) => Promise<Result<ReceiptWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  findReceiptXml: (receiptId: ReceiptId) => Promise<Result<string | null, PersistenceUnavailable>>;
  storeReceiptXml: (receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>;
  /** Streams a stored provider link: the first byte within `firstByteMs`, then no pause longer than `idleMs`. */
  fetchProviderFile: ReceiptProvider["openFile"];
  drawReceiptPdf: DrawReceiptPdf;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ xmlFetchTimeoutMs: number; pdfFirstByteTimeoutMs: number; pdfIdleTimeoutMs: number }>;
  log: InvoicingLog;
}>;

const unavailable = (stage: FileUnavailable["stage"], message: string): FileUnavailable => ({ code: "FILE_UNAVAILABLE", message, stage, providerStatusCode: null });

/** The XML comes from Yoyos's own copy, fetched and stored on demand while missing. The PDF is drawn from the stored document (`own`), or streamed from the provider for documents issued before Yoyos drew them. */
export async function downloadReceiptFile(input: DownloadReceiptFileInput, access: SellerAccess, deps: DownloadReceiptFileDeps): Promise<Result<DownloadedFile, DownloadReceiptFileError>> {
  if (!deps.countryOf(access.country)) return err(invoicingUnavailable());
  const found = await deps.findReceipt(input.receiptId);
  if (!found.success) return found;
  // A receipt of another order or company is "not found", never a hint that it exists.
  if (!found.data || found.data.receipt.orderId !== input.orderId) return err({ code: "RECEIPT_NOT_FOUND", message: "Receipt not found" });
  const { receipt, document } = found.data;
  const filename = `${receipt.series}-${receipt.number}.${input.file}`;
  const failed = (error: FileUnavailable): Result<never, FileUnavailable> => {
    deps.log.warn({ event: "electronic_receipt_file_failed", companyId: access.companyId, receiptId: receipt.id, file: input.file, providerStatusCode: error.providerStatusCode, stage: error.stage }, "electronic_receipt_file_failed");
    return err(error);
  };

  if (input.file === "xml") {
    let xml = await deps.findReceiptXml(receipt.id);
    if (!xml.success) return xml;
    if (xml.data === null && receipt.status === "issued") {
      const stored = await deps.storeReceiptXml(receipt, "download", deps.signalAfter(deps.limits.xmlFetchTimeoutMs));
      if (stored.success) xml = await deps.findReceiptXml(receipt.id);
      if (!xml.success) return xml;
    }
    return xml.data === null ? failed(unavailable("unreachable", "The XML is not available")) : ok({ kind: "xml", filename, body: xml.data });
  }

  if (receipt.pdfSource === "own") {
    // The stamp is the provider's hash once it answered: issued, or rejected after it was issued.
    const stamp = receipt.status === "issued" || (receipt.status === "rejected" && receipt.provider) ? { hash: receipt.provider!.hash } : null;
    const drawn = await deps.drawReceiptPdf({ document, totals: receipt.totals, stamp });
    if (!drawn.success) {
      deps.log.error({ event: "electronic_receipt_pdf_failed", companyId: access.companyId, receiptId: receipt.id, errorCode: drawn.error.code, reason: drawn.error.message }, "electronic_receipt_pdf_failed");
      return drawn;
    }
    return ok({ kind: "pdf", filename, body: drawn.data, contentType: "application/pdf" });
  }

  const link = receipt.status === "issued" ? receipt.provider.files.pdf : null;
  if (!link) return failed(unavailable("not_issued", "The receipt has no PDF"));
  const file = await deps.fetchProviderFile(access.companyId, link, { firstByteMs: deps.limits.pdfFirstByteTimeoutMs, idleMs: deps.limits.pdfIdleTimeoutMs });
  if (!file.success) return failed(file.error);
  return ok({ kind: "pdf", filename, body: file.data.body, contentType: file.data.contentType ?? "application/pdf" });
}
