const zone = "America/Lima";
const timeFormat = (locale: string) => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone });
const dayKey = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(value);

/** «10:42», in Lima time. */
export const limaTime = (iso: string, locale: string) => timeFormat(locale).format(new Date(iso));

/** «hoy 10:42» for today's payments; another day shows the short date before the time. */
export function walletPaymentTime(t: (key: "walletToday", options: { time: string }) => string, iso: string, locale: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const time = limaTime(iso, locale);
  if (dayKey(at) === dayKey(now)) return t("walletToday", { time });
  return `${new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: zone }).format(at)} ${time}`;
}
