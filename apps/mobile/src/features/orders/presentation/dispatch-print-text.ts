import type { TFunction } from "i18next";
import type { DispatchLabelExclusion } from "@shared/dispatch-label/types";
import { fitCount, hasUnknown, sentCount, type DispatchPrintBatch } from "@mobile/features/orders/application/dispatch-print-session";
import type { PrinterDescription } from "@mobile/features/printing/composition";

/** Only the Brother confirms a print: one label merely delivered, or marked by the seller, keeps the batch from claiming it. */
const allPrinted = (batch: DispatchPrintBatch) => batch.entries.every(({ state }) =>
  state.status !== "confirmed-by-user" && (state.status !== "confirmed" || state.receipt.confirmation === "sdk"));

/** «5 de 12 rótulos enviados», over the labels that fit the paper. «Impresos» needs a printer known to confirm it. */
export const progressText = (t: TFunction, batch: DispatchPrintBatch, printer: PrinterDescription | null) =>
  t(allPrinted(batch) && printer?.completion === "printed" ? "dispatchProgress" : "dispatchProgressSent", { done: sentCount(batch), count: fitCount(batch) });

/** What was sent, when the batch ends. */
export function doneText(t: TFunction, batch: DispatchPrintBatch): string {
  const count = sentCount(batch);
  if (!count) return t("dispatchNoneSent");
  return t(allPrinted(batch) ? "dispatchDonePrinted" : "dispatchDoneSent", { count });
}

const unsent = (batch: DispatchPrintBatch) => batch.entries.filter(({ state }) => state.status !== "confirmed" && state.status !== "confirmed-by-user" && state.status !== "unknown");

/** Nothing is confirmed and something may have come out: «no label was printed» is not said. */
export const noneSurelySent = (batch: DispatchPrintBatch) => !sentCount(batch) && hasUnknown(batch);

/** What was not printed, one line per kind. */
export function missingTexts(t: TFunction, batch: DispatchPrintBatch): string[] {
  const orders = batch.left.length + unsent(batch).length;
  const uncertain = batch.entries.filter(({ state }) => state.status === "unknown").length;
  return [orders ? t("dispatchNotPrinted", { count: orders }) : null, uncertain ? t("dispatchUncertain", { count: uncertain }) : null]
    .filter((text) => text !== null);
}

/** The summary in one line, for the card. */
export function summaryLine(t: TFunction, batch: DispatchPrintBatch): string {
  const count = sentCount(batch);
  const sent = count ? t(allPrinted(batch) ? "dispatchCountPrinted" : "dispatchCountSent", { count }) : t("dispatchNoneSent");
  return [noneSurelySent(batch) ? null : sent, ...missingTexts(t, batch)].filter(Boolean).join(" ");
}

const exclusionText = (t: TFunction, exclusion: DispatchLabelExclusion) => exclusion.code === "MISSING_DATA"
  ? t("dispatchMissingData", { fields: exclusion.fields.map((field) => t(`dispatchField_${field}`)).join(", ") }) : t(`dispatchExcluded_${exclusion.code}`);

/** Every order of the batch without a confirmed label, with why, in the order they were asked for. */
export function missingOrders(t: TFunction, batch: DispatchPrintBatch, asked: readonly Readonly<{ id: string; number: number }>[]) {
  const reasons = new Map<string, string>(batch.left.map(({ orderId, reason }) => [orderId, reason === "unreadable" ? t("dispatchOrderUnreadable") : exclusionText(t, reason)]));
  for (const { orderId, state } of batch.entries) {
    if (state.status === "confirmed" || state.status === "confirmed-by-user") continue;
    reasons.set(orderId, state.status === "does-not-fit" ? t("dispatchExcluded_LABEL_CONTENT_OVERFLOW")
      : t(state.status === "unknown" ? "dispatchState_unknown" : "dispatchState_not-sent"));
  }
  return asked.flatMap((order) => {
    const reason = reasons.get(order.id);
    return reason ? [{ ...order, reason }] : [];
  });
}
