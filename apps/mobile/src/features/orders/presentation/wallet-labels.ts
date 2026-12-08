import { limaCalendarDay, salesTimeZone } from "@shared/orders-date";

const timeFormat = (locale: string) => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: salesTimeZone });
const dayTimeFormat = (locale: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: salesTimeZone });

/** «10:42», in Lima time. */
export const limaTime = (iso: string, locale: string) => timeFormat(locale).format(new Date(iso));

/** «hoy 10:42» for today's payments; another day shows its short date and time from one formatter. */
export function walletPaymentTime(t: (key: "walletToday", options: { time: string }) => string, iso: string, locale: string, now: Date = new Date()): string {
  const at = new Date(iso);
  return limaCalendarDay(at) === limaCalendarDay(now) ? t("walletToday", { time: limaTime(iso, locale) }) : dayTimeFormat(locale).format(at);
}
