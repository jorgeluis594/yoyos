import type { TFunction } from "i18next";

/** «hace 12 min», counted from `at`; under a minute reads as one minute. */
export function agoText(t: TFunction, at: Date, now: Date): string {
  const minutes = Math.max(1, Math.floor((now.getTime() - at.getTime()) / 60_000));
  if (minutes < 60) return t("paymentReaderAgoMinutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? t("paymentReaderAgoHours", { count: hours }) : t("paymentReaderAgoDays", { count: Math.floor(hours / 24) });
}

