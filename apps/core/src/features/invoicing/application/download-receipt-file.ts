import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { IssuedReceipt, ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import type { XmlTrigger, XmlUnavailable } from "@core/src/features/invoicing/application/store-receipt-xml";

export type DownloadReceiptFileInput = Readonly<{ orderId: OrderId; receiptId: ReceiptId; file: "pdf" | "xml" }>;
export type FileUnavailable = Readonly<{ code: "FILE_UNAVAILABLE"; message: string; stage: "first_byte_timeout" | "idle_timeout" | "status" | "unreachable" | "not_issued"; providerStatusCode: number | null }>;
export type ReadableFile = Readonly<{ body: ReadableStream<Uint8Array>; contentType: string | null }>;
export type DownloadedFile =
  | Readonly<{ kind: "xml"; filename: string; body: string }>
  | Readonly<{ kind: "pdf"; filename: string; body: ReadableStream<Uint8Array>; contentType: string }>;
export type DownloadReceiptFileError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | FileUnavailable
  | Readonly<{ code: "RECEIPT_NOT_FOUND"; message: string }>;

export type DownloadReceiptFileDeps = Readonly<{
  countryOf: (country: string) => unknown;
  findReceipt: (receiptId: ReceiptId) => Promise<Result<ReceiptWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  findReceiptXml: (receiptId: ReceiptId) => Promise<Result<string | null, PersistenceUnavailable>>;
  storeReceiptXml: (receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal) => Promise<Result<IssuedReceipt, XmlUnavailable>>;
  /** Streams a stored Factpro link: the first byte within `firstByteMs`, then no pause longer than `idleMs`. */
  fetchProviderFile: (companyId: string, link: string, options: Readonly<{ firstByteMs: number; idleMs: number }>) => Promise<Result<ReadableFile, FileUnavailable>>;
  signalAfter: (ms: number) => AbortSignal;
  limits: Readonly<{ xmlFetchTimeoutMs: number; pdfFirstByteTimeoutMs: number; pdfIdleTimeoutMs: number }>;
  log: InvoicingLog;
}>;

const unavailable = (stage: FileUnavailable["stage"], message: string): FileUnavailable => ({ code: "FILE_UNAVAILABLE", message, stage, providerStatusCode: null });

/** The XML comes from Yoyos's own copy, fetched and stored on demand while missing; the PDF is streamed from Factpro and never copied. */
export async function downloadReceiptFile(input: DownloadReceiptFileInput, access: SellerAccess, deps: DownloadReceiptFileDeps): Promise<Result<DownloadedFile, DownloadReceiptFileError>> {
  if (!deps.countryOf(access.country)) return err(invoicingUnavailable());
  const found = await deps.findReceipt(input.receiptId);
  if (!found.success) return found;
  // A receipt of another order or company is "not found", never a hint that it exists.
  if (!found.data || found.data.receipt.orderId !== input.orderId) return err({ code: "RECEIPT_NOT_FOUND", message: "Receipt not found" });
  const { receipt } = found.data;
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

  const link = receipt.status === "issued" ? receipt.provider.files.pdf : null;
  if (!link) return failed(unavailable("not_issued", "The receipt has no PDF"));
  const file = await deps.fetchProviderFile(access.companyId, link, { firstByteMs: deps.limits.pdfFirstByteTimeoutMs, idleMs: deps.limits.pdfIdleTimeoutMs });
  if (!file.success) return failed(file.error);
  return ok({ kind: "pdf", filename, body: file.data.body, contentType: file.data.contentType ?? "application/pdf" });
}
