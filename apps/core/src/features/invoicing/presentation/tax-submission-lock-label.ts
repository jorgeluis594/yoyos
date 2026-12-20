import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";

export const documentNumberOf = (taxDocument: Readonly<{ series: string; number: number }>) => `${taxDocument.series}-${taxDocument.number}`;

/**
 * What the save confirmation (and, for a lock, the cancel note) names: the live boleta or factura while the order has a lock, otherwise the nota de venta.
 * `null` while the order has neither. A lock whose card is unreadable (or a rejected document) still locks: its texts are the generic ones.
 * The result is the label shape the orders presentation reads (`SaleDocumentLabel` in orders).
 */
export function saveConfirmLabelOf(lock: Readonly<{ status: "issued" | "in_doubt" }> | null, card: SaleDocumentCardJson | null) {
  const live = card?.kind === "tax_document" && card.taxDocument.status !== "rejected" ? card.taxDocument : null;
  if (lock) return { status: lock.status, document: live ? { type: live.kind, number: documentNumberOf(live) } : null };
  const note = card && card.kind !== "unavailable" ? card.salesNote : null;
  return note ? { status: "issued" as const, document: { type: "sales_note" as const, number: documentNumberOf(note) } } : null;
}
