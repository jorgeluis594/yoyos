import type { TFunction } from "i18next";
import type { Money } from "@shared/money";
import { salesTimeZone } from "@shared/orders-date";

const locale = (language: string) => language === "pt" || language === "pt-BR" ? "pt-BR" : "es-PE";

export const money = (value: Money, language: string) =>
  new Intl.NumberFormat(locale(language), { style: "currency", currency: value.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value.amount);
export const timeOf = (iso: string, language: string) => new Date(iso).toLocaleTimeString(locale(language), { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone });
export const dayOf = (iso: string, language: string) => new Date(iso).toLocaleDateString(locale(language), { day: "numeric", month: "short", year: "numeric", timeZone: salesTimeZone });
export const momentOf = (iso: string, language: string) => `${dayOf(iso, language)}, ${timeOf(iso, language)}`;

/** Core sends an empty name for a deleted account. */
export const personNameText = (t: TFunction, name: string) => name === "" ? t("cashRegister.deletedAccount") : name;

export function isToday(iso: string): boolean {
  const day = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: salesTimeZone });
  return day(new Date(iso)) === day(new Date());
}

/** «Cuadra», «Faltan S/ 4.00» or «Sobran S/ 2.00»: counted minus expected. */
export function differenceText(t: TFunction, difference: Money, language: string): string {
  if (difference.amount === 0) return t("cashRegister.difference.even");
  const amount = money({ ...difference, amount: Math.abs(difference.amount) }, language);
  return t(difference.amount < 0 ? "cashRegister.difference.missing" : "cashRegister.difference.over", { amount });
}
