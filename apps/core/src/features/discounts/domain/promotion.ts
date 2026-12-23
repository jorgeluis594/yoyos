import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { promotionPrice, type DiscountPeriod, type DiscountValue } from "@shared/discounts";
import type { Money } from "@shared/money";
import type { PricedProduct } from "@core/src/features/products";
import { discountLimits, invalid, isAmount, parseNameAndDates, sameIds, type DiscountError } from "@core/src/features/discounts/domain/discount";

export type PromotionContent = Readonly<{ name: string; value: DiscountValue; productIds: readonly string[]; startsOn: string; endsOn: string }>;
export type StoredPromotion = PromotionContent & DiscountPeriod & Readonly<{ id: string; version: number; createdAt: Date; endsOn: string }>;

export function parsePromotion(input: PromotionContent): Result<PromotionContent, DiscountError> {
  const shared = parseNameAndDates(input);
  if (!shared.success) return shared;
  if (shared.data.endsOn === null) return err(invalid("endsOn"));
  const { value } = input;
  const validValue = value.kind === "percent" ? Number.isInteger(value.percent) && value.percent >= 1 && value.percent <= 99 : isAmount(value.amount.amount);
  if (!validValue) return err(invalid("value"));
  const productIds = [...new Set(input.productIds)];
  if (productIds.length === 0 || productIds.length > discountLimits.products) return err(invalid("products"));
  return ok({ name: shared.data.name, value, productIds, startsOn: shared.data.startsOn, endsOn: shared.data.endsOn });
}

const sameValue = (a: DiscountValue, b: DiscountValue) => a.kind === "percent"
  ? b.kind === "percent" && a.percent === b.percent
  : b.kind === "amount" && a.amount.amount === b.amount.amount;

export const samePromotion = (a: PromotionContent, b: PromotionContent) =>
  a.name === b.name && a.startsOn === b.startsOn && a.endsOn === b.endsOn && sameValue(a.value, b.value) && sameIds(a.productIds, b.productIds);

/** Every price a product can be charged at, with where it comes from. */
export const pricesOf = (product: PricedProduct): readonly Readonly<{ price: Money; variant: string; minQuantity: number | null }>[] =>
  product.variants.flatMap((variant) => [
    { price: variant.salePrice, variant: variant.label, minQuantity: null },
    ...variant.volumePrices.map((tier) => ({ price: tier.unitPrice, variant: variant.label, minQuantity: tier.minQuantity })),
  ]);

/** The prices the promotion does not reach, lowest first; an empty list means it applies everywhere. */
export function unreachedPrices(product: PricedProduct, value: DiscountValue) {
  return pricesOf(product).filter(({ price }) => promotionPrice(price, { id: "", name: "", value }) === null)
    .sort((a, b) => a.price.amount - b.price.amount);
}

/** An amount must be lower than every price of every chosen product; the first one it reaches is named. A percentage is always accepted. */
export function checkAmountBelowPrices(value: DiscountValue, products: readonly PricedProduct[]): Result<void, DiscountError> {
  if (value.kind === "percent") return ok(undefined);
  for (const product of products) {
    const [lowest] = unreachedPrices(product, value);
    if (lowest) return err({ code: "AMOUNT_REACHES_PRICE", productName: product.name, price: lowest.price, message: "The amount reaches a price" });
  }
  return ok(undefined);
}
