import { resolveUnitPrice, type VariantPricing } from "@shared/volume-prices";
import { priceLine, type Promotion } from "@shared/discounts";
import type { Money } from "@shared/money";
import { mentionedPriceOf, type StatedPrice } from "@core/src/features/orders/domain/mentioned-price";

export type BuyerPrice = Readonly<{ amount: number; per: StatedPrice["per"] }>;

const cents = (value: number) => Math.round(value * 100);

/**
 * Whether the buyer states less than what the order charges for the same `units`, at `unitPrice`. Without an explicit basis the reading closer to
 * that price wins, as for a mentioned price.
 */
export function asksLowerPrice(stated: BuyerPrice, units: number, unitPrice: Money): boolean {
  const mentioned = mentionedPriceOf({ amount: String(stated.amount), currency: "not_named", per: stated.per }, units, unitPrice);
  return mentioned !== null && cents(mentioned.amount.amount) < cents(unitPrice.amount) * mentioned.units;
}

/** What a pending would be charged per unit at its cheapest fitting variant, with volume prices and promotions; null without a variant. */
export function cheapestUnitPrice(variants: readonly Readonly<{ pricing: VariantPricing; promotions: readonly Promotion[] }>[], units: number): Money | null {
  return variants.map(({ pricing, promotions }) => priceLine({ regularUnitPrice: resolveUnitPrice(pricing, units), promotions, manual: null }).unitPrice)
    .reduce<Money | null>((cheapest, price) => (!cheapest || price.amount < cheapest.amount ? price : cheapest), null);
}
