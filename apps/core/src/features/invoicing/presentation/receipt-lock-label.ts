import type { TFunction } from "i18next";
import type { ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";

/** What the order's parts say about its live boleta or factura: the aggregate's lock state and, when the card could be read, the document's type and number. */
export type ReceiptLockLabel = Readonly<{
  status: "issued" | "in_doubt";
  document: Readonly<{ type: "boleta" | "factura"; number: string }> | null;
}>;

export const receiptNumberOf = (receipt: Readonly<{ series: string; number: number }>) => `${receipt.series}-${receipt.number}`;

/** `null` while the order has no lock. A lock whose card is unreadable (or not a live attempt) still locks: its texts are the generic ones. */
export function receiptLockLabelOf(lock: Readonly<{ status: "issued" | "in_doubt" }> | null, card: ReceiptCardJson | null): ReceiptLockLabel | null {
  if (!lock) return null;
  const live = card?.kind === "attempt" && card.receipt.status !== "rejected" ? card.receipt : null;
  return { status: lock.status, document: live ? { type: live.documentType, number: receiptNumberOf(live) } : null };
}

export type ReceiptLockNote = "products" | "delivery" | "cancel" | "refused" | "undo";

/** The text of one lock note. «Cancelar» says whether the document was confirmed; the others read the same in both states. */
export function receiptLockText(t: TFunction, note: ReceiptLockNote, label: ReceiptLockLabel | null): string {
  const document = label?.document ? t("receiptLock.named", { type: t(`receiptLock.type.${label.document.type}`), number: label.document.number }) : t("receiptLock.generic");
  if (note === "cancel") return t(label?.status === "in_doubt" ? "receiptLock.cancelInDoubt" : "receiptLock.cancelIssued", { document });
  return t(`receiptLock.${note}`, { document });
}
