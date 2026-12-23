import type { TFunction } from "i18next";
import { salesTimeZone } from "@shared/orders-date";
import { formatCurrency } from "@core/app/format-currency";
import type { MoneyJson } from "@core/src/features/cash-register/presentation/schemas";

const locale = (language: string) => language === "pt" || language === "pt-BR" ? "pt-BR" : "es-PE";

export const money = (value: MoneyJson, language: string) => formatCurrency(value.amount, value.currency, language);
export const timeOf = (iso: string, language: string) => new Date(iso).toLocaleTimeString(locale(language), { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone });
export const dayOf = (iso: string, language: string) => new Date(iso).toLocaleDateString(locale(language), { day: "numeric", month: "short", year: "numeric", timeZone: salesTimeZone });
export const momentOf = (iso: string, language: string) => `${dayOf(iso, language)}, ${timeOf(iso, language)}`;

/** «Cuadra», «Faltan S/ 4.00» or «Sobran S/ 2.00»: counted minus expected. */
export function differenceText(t: TFunction, difference: MoneyJson, language: string): string {
  if (difference.amount === 0) return t("cashRegister.difference.even");
  const amount = money({ ...difference, amount: Math.abs(difference.amount) }, language);
  return t(difference.amount < 0 ? "cashRegister.difference.missing" : "cashRegister.difference.over", { amount });
}

/** The amount as typed, with a point or a comma; `null` when it is not zero or more with up to two decimals. */
export const amountOf = (typed: string): number | null => /^\d{1,13}([.,]\d{1,2})?$/.test(typed.trim()) ? Number(typed.trim().replace(",", ".")) : null;
