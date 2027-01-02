import type { TFunction } from "i18next";
import type { DiscountValue } from "@shared/discounts";
import { formatCurrency } from "@core/app/format-currency";

/** «20 dic» of a stored calendar day, which has no time zone to move it. */
export const formatDay = (day: string, language: string) =>
  new Intl.DateTimeFormat(language === "pt" ? "pt-BR" : "es-PE", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00.000Z`)).replace(".", "");

export const formatAmount = (money: Readonly<{ amount: number; currency: string }>, language: string) => formatCurrency(money.amount, money.currency, language);

export const valueText = (value: DiscountValue, language: string, t: TFunction) => value.kind === "percent"
  ? t("discounts.percentValue", { percent: value.percent })
  : t("discounts.amountValue", { amount: formatAmount(value.amount, language) });

export type DiscountReach = Readonly<{ kind: "products" | "zones"; count: number } | { kind: "all_zones" }>;

/** «3 productos», «1 zona» or «Todas las zonas». */
export const reachText = (reach: DiscountReach, t: TFunction) => reach.kind === "all_zones" ? t("discounts.reach.allZones")
  : t(reach.kind === "products" ? "discounts.reach.products" : "discounts.reach.zones", { count: reach.count });
