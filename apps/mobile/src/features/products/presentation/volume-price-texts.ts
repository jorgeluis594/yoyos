import { volumePriceLimits, type VolumePriceIssue } from "@shared/volume-prices";
import type { Currency } from "@shared/money";

type Translate = (key: string, options?: Record<string, unknown>) => string;
export type TierText = Readonly<{ minQuantity: number; unitPrice: number }>;

/** An amount in the shop's currency, as Precio de venta shows it. */
export const moneyText = (amount: number, currency: Currency, language: string) =>
  new Intl.NumberFormat(language === "pt-BR" ? "pt-BR" : "es-PE", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);

/** The text of one issue of the panel's rows. `minimum` is what the typed minimum was, for the «Desde 1» text. */
export function tierIssueText(issue: VolumePriceIssue, minimum: number | null, rows: readonly Readonly<{ min: number | null }>[], format: (amount: number) => string, t: Translate): string {
  const reference = issue.reference;
  switch (issue.reason) {
    case "REQUIRED": return t("volumePricesRequired");
    case "INVALID_MIN_QUANTITY":
      return minimum === 1 ? t("volumePricesMinOne") : t("volumePricesMinInvalid", { min: volumePriceLimits.minQuantity, max: volumePriceLimits.maxQuantity });
    case "DUPLICATE_MIN_QUANTITY": return t("volumePricesDuplicate", { min: rows[issue.tierIndex ?? -1]?.min ?? "" });
    case "INVALID_PRICE": return t("volumePricesPriceInvalid");
    case "INVALID_PRECISION": return t("maxTwoDecimals");
    case "NOT_BELOW_SALE_PRICE": return t("volumePricesBelowSale", { amount: reference ? format(reference.unitPrice) : "" });
    case "NOT_DECREASING": return t("volumePricesDecreasing", { min: reference?.minQuantity ?? "", amount: reference ? format(reference.unitPrice) : "" });
    case "TOO_MANY_VOLUME_PRICES": return t("volumePricesMax", { count: volumePriceLimits.maxTiers });
  }
}

/** The sale price is not above this tier: «Debe ser mayor que el precio desde 10 unidades (S/ 8.00).» */
export const saleConflictText = (tier: TierText, format: (amount: number) => string, t: Translate) =>
  t("volumePricesSaleAboveTier", { min: tier.minQuantity, amount: format(tier.unitPrice) });
