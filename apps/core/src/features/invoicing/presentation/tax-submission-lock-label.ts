import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";

export const documentNumberOf = (taxDocument: Readonly<{ series: string; number: number }>) => `${taxDocument.series}-${taxDocument.number}`;

/** `null` while the order has no lock. A lock whose card is unreadable (or a rejected document) still locks: its texts are the generic ones. The result is the label shape the orders presentation reads (`SaleDocumentLabel` in orders). */
export function taxSubmissionLockLabelOf(lock: Readonly<{ status: "issued" | "in_doubt" }> | null, card: SaleDocumentCardJson | null) {
  if (!lock) return null;
  const live = card?.kind === "tax_document" && card.taxDocument.status !== "rejected" ? card.taxDocument : null;
  return { status: lock.status, document: live ? { type: live.kind, number: documentNumberOf(live) } : null };
}
