import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { DocumentSeries } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { canIssueSalesNote, type OrderDocumentKinds, type SalesNoteRefusal } from "@core/src/features/invoicing/domain/sales-note";
import { salesNotePreviewOf, type SalesNotePreview } from "@core/src/features/invoicing/application/sale-document-rules";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type PreviewSalesNoteInput = Readonly<{ orderId: OrderId }>;
export type PreviewSalesNoteError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | SalesNoteRefusal | BuildLinesError
  | Readonly<{ code: "ORDER_NOT_FOUND"; message: string }>;

export type PreviewSalesNoteDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** Without a transaction it reads without a lock. */
  findOrderForSaleDocument: (orderId: OrderId) => Promise<Result<OrderForSaleDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  findOrderDocumentKinds: (orderId: OrderId) => Promise<Result<OrderDocumentKinds, PersistenceUnavailable>>;
  /** The stored `sales_note` series without locking it; `null` when the company never saved or used one. */
  findDocumentSeries: (kind: "sales_note") => Promise<Result<DocumentSeries | null, PersistenceUnavailable>>;
  sha256Hex: (text: string) => string;
  clock: () => Date;
}>;

/** Shows the seller the nota de venta Yoyos would issue. The number is never shown before issuing: only the series. */
export async function previewSalesNote(input: PreviewSalesNoteInput, access: SellerAccess, deps: PreviewSalesNoteDeps): Promise<Result<SalesNotePreview, PreviewSalesNoteError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const order = await deps.findOrderForSaleDocument(input.orderId);
  if (!order.success) return order;
  if (!order.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const kinds = await deps.findOrderDocumentKinds(input.orderId);
  if (!kinds.success) return kinds;
  const allowed = canIssueSalesNote(order.data, kinds.data);
  if (!allowed.success) return allowed;
  const stored = await deps.findDocumentSeries("sales_note");
  if (!stored.success) return stored;
  const preview = salesNotePreviewOf(order.data, stored.data?.series ?? rules.salesNote.defaultSeries, deps.clock(), rules, deps.sha256Hex);
  return preview.success ? ok(preview.data) : preview;
}
