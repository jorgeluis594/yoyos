import type { TFunction } from "i18next";

/** What the order's parts say about its live sale document: the aggregate's lock state and, when the card could be read, the document's type and number. A nota de venta has no lock: it only names itself in the save confirmation. */
export type SaleDocumentLabel = Readonly<{
  status: "issued" | "in_doubt";
  document: Readonly<{ type: "consumer" | "business" | "sales_note"; number: string }> | null;
}>;

const documentOf = (t: TFunction, label: SaleDocumentLabel | null) =>
  label?.document ? t("taxSubmissionLock.named", { type: t(`taxSubmissionLock.type.${label.document.type}`), number: label.document.number }) : t("taxSubmissionLock.generic");

/** Stands for the number while the text is built, so the view can wrap it in a span that never breaks. */
const numberMarker = "\u0001";

/**
 * The note of **Cancelar pedido**: cancelling does not void the sale document. One text for every live state: the document exists in Yoyos and is sent whatever its state.
 * The text comes in three parts so the view can keep the number on one line: `before` (ending in a no-break space when a number follows), `number` and `after`.
 */
export function taxSubmissionCancelParts(t: TFunction, label: SaleDocumentLabel | null): Readonly<{ before: string; number: string | null; after: string }> {
  const key = "taxSubmissionLock.cancelIssued";
  if (!label?.document) return { before: t(key, { document: documentOf(t, label) }), number: null, after: "" };
  const [before = "", after = ""] = t(key, { document: documentOf(t, { ...label, document: { ...label.document, number: numberMarker } }) }).split(numberMarker);
  return { before: before.replace(/ $/, "\u00a0"), number: label.document.number, after };
}

/**
 * The save confirmation of an order with a live sale document: what it says about the document, and that saving does not change it.
 * The title comes in two parts so the view can keep the number on one line: `lead` and, when known, `number`.
 */
export function saleDocumentSaveConfirmText(t: TFunction, label: SaleDocumentLabel | null): Readonly<{ lead: string; number: string | null; body: string }> {
  const type = label?.document ? t(`taxSubmissionLock.type.${label.document.type}`) : null;
  return {
    lead: t("taxSubmissionLock.saveConfirm.title", { document: type ? t("taxSubmissionLock.saveConfirm.theType", { type }) : t("taxSubmissionLock.generic") }),
    number: label?.document?.number ?? null,
    body: t("taxSubmissionLock.saveConfirm.body", { document: type ? t("taxSubmissionLock.saveConfirm.theType", { type }) : t("taxSubmissionLock.saveConfirm.theGeneric") }),
  };
}
