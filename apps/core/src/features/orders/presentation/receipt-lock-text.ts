import type { TFunction } from "i18next";

/** What the order's parts say about its live boleta or factura: the aggregate's lock state and, when the card could be read, the document's type and number. */
export type ReceiptLockLabel = Readonly<{
  status: "issued" | "in_doubt";
  document: Readonly<{ type: "consumer" | "business"; number: string }> | null;
}>;

const documentOf = (t: TFunction, label: ReceiptLockLabel | null) =>
  label?.document ? t("receiptLock.named", { type: t(`receiptLock.type.${label.document.type}`), number: label.document.number }) : t("receiptLock.generic");

/** Stands for the number while the text is built, so the view can wrap it in a span that never breaks. */
const numberMarker = "\u0001";

/**
 * The note of **Cancelar pedido**: cancelling does not void the receipt. It says whether the document was confirmed.
 * The text comes in three parts so the view can keep the number on one line: `before` (ending in a no-break space when a number follows), `number` and `after`.
 */
export function receiptCancelParts(t: TFunction, label: ReceiptLockLabel | null): Readonly<{ before: string; number: string | null; after: string }> {
  const key = label?.status === "in_doubt" ? "receiptLock.cancelInDoubt" : "receiptLock.cancelIssued";
  if (!label?.document) return { before: t(key, { document: documentOf(t, label) }), number: null, after: "" };
  const [before = "", after = ""] = t(key, { document: documentOf(t, { ...label, document: { ...label.document, number: numberMarker } }) }).split(numberMarker);
  return { before: before.replace(/ $/, "\u00a0"), number: label.document.number, after };
}

/** The same note as one plain text. */
export const receiptCancelText = (t: TFunction, label: ReceiptLockLabel | null): string => {
  const { before, number, after } = receiptCancelParts(t, label);
  return `${before}${number ?? ""}${after}`;
};

/**
 * The save confirmation of an order with a live receipt: what it says about the document, and that saving does not change it.
 * The title comes in two parts so the view can keep the number on one line: `lead` and, when known, `number`.
 */
export function receiptSaveConfirmText(t: TFunction, label: ReceiptLockLabel | null): Readonly<{ lead: string; number: string | null; body: string }> {
  const type = label?.document ? t(`receiptLock.type.${label.document.type}`) : null;
  return {
    lead: t("receiptLock.saveConfirm.title", { document: type ? t("receiptLock.saveConfirm.theType", { type }) : t("receiptLock.generic") }),
    number: label?.document?.number ?? null,
    body: t("receiptLock.saveConfirm.body", { document: type ? t("receiptLock.saveConfirm.theType", { type }) : t("receiptLock.saveConfirm.theGeneric") }),
  };
}
