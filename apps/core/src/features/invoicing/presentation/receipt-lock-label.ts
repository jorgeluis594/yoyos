import type { ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";

export const receiptNumberOf = (receipt: Readonly<{ series: string; number: number }>) => `${receipt.series}-${receipt.number}`;

/** `null` while the order has no lock. A lock whose card is unreadable (or not a live attempt) still locks: its texts are the generic ones. The result is the label shape the orders presentation reads (`ReceiptLockLabel` in orders). */
export function receiptLockLabelOf(lock: Readonly<{ status: "issued" | "in_doubt" }> | null, card: ReceiptCardJson | null) {
  if (!lock) return null;
  const live = card?.kind === "attempt" && card.receipt.status !== "rejected" ? card.receipt : null;
  return { status: lock.status, document: live ? { type: live.documentType, number: receiptNumberOf(live) } : null };
}
