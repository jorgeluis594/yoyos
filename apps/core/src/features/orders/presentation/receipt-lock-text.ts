import type { TFunction } from "i18next";

/** What the order's parts say about its live boleta or factura: the aggregate's lock state and, when the card could be read, the document's type and number. */
export type ReceiptLockLabel = Readonly<{
  status: "issued" | "in_doubt";
  document: Readonly<{ type: "consumer" | "business"; number: string }> | null;
}>;

export type ReceiptLockNote = "products" | "delivery" | "cancel" | "refused" | "undo";

/** The text of one lock note. «Cancelar» says whether the document was confirmed; the others read the same in both states. */
export function receiptLockText(t: TFunction, note: ReceiptLockNote, label: ReceiptLockLabel | null): string {
  const document = label?.document ? t("receiptLock.named", { type: t(`receiptLock.type.${label.document.type}`), number: label.document.number }) : t("receiptLock.generic");
  if (note === "cancel") return t(label?.status === "in_doubt" ? "receiptLock.cancelInDoubt" : "receiptLock.cancelIssued", { document });
  return t(`receiptLock.${note}`, { document });
}
