import { salesTimeZone } from "@shared/orders-date";

/** «30 dic 2026»: the store's day, with the short month without its dot. */
export function connectionDate(iso: string, language: string): string {
  const parts = new Intl.DateTimeFormat(language.startsWith("pt") ? "pt-BR" : "es-PE", { day: "numeric", month: "short", year: "numeric", timeZone: salesTimeZone }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((found) => found.type === type)?.value.replace(".", "") ?? "";
  return `${part("day")} ${part("month")} ${part("year")}`;
}
