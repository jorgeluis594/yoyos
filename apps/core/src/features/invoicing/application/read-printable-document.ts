import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { OrderDocumentKinds, SalesNote, SalesNoteSnapshot } from "@core/src/features/invoicing/domain/sales-note";
import { stampOf, type DrawSaleDocumentPdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import type { PrintableSaleDocument } from "@core/src/features/invoicing/application/printable-sale-document";
import type { TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

type ReadFailure = PersistenceUnavailable | InvalidStoredData;
/** What the country's printed documents say, without drawing them. */
export type PrintableContent = Readonly<{
  taxDocument: (input: Parameters<DrawSaleDocumentPdf>[0]) => PrintableSaleDocument;
  salesNote: (note: SalesNoteSnapshot) => PrintableSaleDocument;
}>;

export type ReadPrintableDocumentDeps = Readonly<{
  /** `null` where invoicing is off. */
  contentOf: (country: string) => PrintableContent | null;
  findOrderTaxDocumentId: (orderId: OrderId) => Promise<Result<SaleDocumentId | null, PersistenceUnavailable>>;
  findTaxSubmission: (saleDocumentId: SaleDocumentId) => Promise<Result<TaxSubmissionWithDocument | null, ReadFailure>>;
  findOrderDocumentKinds: (orderId: OrderId) => Promise<Result<OrderDocumentKinds, PersistenceUnavailable>>;
  findSalesNote: (saleDocumentId: SaleDocumentId, orderId: OrderId) => Promise<Result<SalesNote | null, ReadFailure>>;
}>;

/**
 * What an order prints: its boleta or factura unless it was rejected, otherwise its nota de venta, otherwise `null`. An order with one of
 * them where invoicing is off is `INVOICING_UNAVAILABLE`, never `null`: it must not print as a sale without a voucher.
 */
export async function readPrintableDocument(input: Readonly<{ orderId: OrderId }>, access: SellerAccess, deps: ReadPrintableDocumentDeps):
  Promise<Result<PrintableSaleDocument | null, InvoicingUnavailable | ReadFailure>> {
  const content = deps.contentOf(access.country);
  const taxId = await deps.findOrderTaxDocumentId(input.orderId);
  if (!taxId.success) return taxId;
  if (taxId.data) {
    const found = await deps.findTaxSubmission(taxId.data);
    if (!found.success) return found;
    if (found.data && found.data.submission.status !== "rejected") {
      if (!content) return err(invoicingUnavailable());
      const { submission, document } = found.data;
      return ok(content.taxDocument({ document, totals: submission.document.totals, stamp: stampOf(submission) }));
    }
  }
  const kinds = await deps.findOrderDocumentKinds(input.orderId);
  if (!kinds.success) return kinds;
  if (!kinds.data.salesNote) return ok(null);
  const note = await deps.findSalesNote(kinds.data.salesNote, input.orderId);
  if (!note.success) return note;
  if (!note.data) return ok(null);
  return content ? ok(content.salesNote(note.data.snapshot)) : err(invoicingUnavailable());
}
