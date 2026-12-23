import { promotionPrice, type DiscountValue } from "@shared/discounts";
import type { Currency, Money } from "@shared/money";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";
import { discountLimits, isAmount, type DiscountField } from "@core/src/features/discounts/domain/discount";
import { sameFreeDelivery, type StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import { pricesOf, samePromotion, unreachedPrices, type StoredPromotion } from "@core/src/features/discounts/domain/promotion";
import type { FreeDeliveryBody, PromotionBody } from "@core/src/features/discounts/presentation/discount-actions";

/** What the forms hold while typing. Numbers stay as text until they are sent. */
export type PromotionDraft = Readonly<{
  name: string; kind: DiscountValue["kind"]; value: string; products: readonly PricedProduct[];
  /** Chosen ids whose product no longer exists. */
  missingIds: readonly string[];
  startsOn: string; endsOn: string;
}>;
export type FreeDeliveryDraft = Readonly<{ name: string; minimum: string; zones: "all" | "some"; zoneIds: readonly string[]; startsOn: string; endsOn: string }>;

export type FieldIssues = Partial<Record<DiscountField, true>>;

/**
 * A typed number with up to two decimals after a comma or a dot; anything else is NaN, an empty field and «1,000» included,
 * which would otherwise be read as one.
 */
export const typedNumber = (text: string) => /^\s*\d+([.,]\d{1,2})?\s*$/.test(text) ? Number(text.trim().replace(",", ".")) : Number.NaN;

export const promotionValue = (draft: Pick<PromotionDraft, "kind" | "value">, currency: Currency): DiscountValue | null => {
  const number = typedNumber(draft.value);
  if (draft.kind === "percent") return Number.isInteger(number) && number >= 1 && number <= 99 ? { kind: "percent", percent: number } : null;
  return isAmount(number) ? { kind: "amount", amount: { amount: number, currency } } : null;
};

export const productIdsOf = (draft: PromotionDraft) => [...draft.products.map((product) => product.id as string), ...draft.missingIds];

const nameAndDates = (draft: Readonly<{ name: string; startsOn: string; endsOn: string }>, endRequired: boolean): FieldIssues => ({
  ...(draft.name.trim() === "" ? { name: true as const } : {}),
  ...(draft.startsOn === "" ? { startsOn: true as const } : {}),
  ...((endRequired && draft.endsOn === "") || (draft.endsOn !== "" && draft.endsOn < draft.startsOn) ? { endsOn: true as const } : {}),
});

export function promotionIssues(draft: PromotionDraft, currency: Currency): FieldIssues {
  const chosen = productIdsOf(draft).length;
  return { ...nameAndDates(draft, true),
    ...(promotionValue(draft, currency) ? {} : { value: true as const }),
    ...(chosen === 0 || chosen > discountLimits.products ? { products: true as const } : {}) };
}

export function freeDeliveryIssues(draft: FreeDeliveryDraft): FieldIssues {
  return { ...nameAndDates(draft, false),
    ...(isAmount(typedNumber(draft.minimum)) ? {} : { minimum: true as const }),
    ...(draft.zones === "some" && draft.zoneIds.length === 0 ? { zones: true as const } : {}) };
}

/** Only for a draft without issues. */
export function promotionBody(draft: PromotionDraft, id: string, version: number | null): PromotionBody {
  const number = typedNumber(draft.value);
  return { id, version, name: draft.name.trim(), value: draft.kind === "percent" ? { kind: "percent", percent: number } : { kind: "amount", amount: number },
    productIds: productIdsOf(draft), startsOn: draft.startsOn, endsOn: draft.endsOn };
}

export function freeDeliveryBody(draft: FreeDeliveryDraft, id: string, version: number | null): FreeDeliveryBody {
  return { id, version, name: draft.name.trim(), minimum: typedNumber(draft.minimum),
    zones: draft.zones === "all" ? { kind: "all" } : { kind: "some", zoneIds: [...draft.zoneIds] }, startsOn: draft.startsOn, endsOn: draft.endsOn || null };
}

/** What a lost answer turned out to be, comparing what core has now with what was sent. */
export type Verification = "saved" | "not_saved" | "changed";

function verify(stored: Readonly<{ version: number }> | null, sentVersion: number | null, same: () => boolean): Verification {
  if (!stored) return "not_saved";
  if (stored.version === sentVersion) return "not_saved";
  return same() ? "saved" : "changed";
}

export function verifyPromotion(stored: StoredPromotion | null, sent: PromotionBody, currency: Currency): Verification {
  const value: DiscountValue = sent.value.kind === "percent" ? sent.value : { kind: "amount", amount: { amount: sent.value.amount, currency } };
  return verify(stored, sent.version, () => samePromotion(stored!, { ...sent, value }));
}

export const verifyFreeDelivery = (stored: StoredFreeDelivery | null, sent: FreeDeliveryBody): Verification =>
  verify(stored, sent.version, () => sameFreeDelivery(stored!, sent));

/**
 * A chosen product's price before and after: the lowest reduced sale price next to that variant's normal one. `from` when the
 * variants' prices differ. Without a value, or where it does not apply, `after` is the normal price.
 */
export function productPrices(product: PricedProduct, value: DiscountValue | null): Readonly<{ before: Money; after: Money; from: boolean }> | null {
  const priced = product.variants.map(({ salePrice }) => ({ before: salePrice,
    after: (value && promotionPrice(salePrice, { id: "", name: "", value })) ?? salePrice }));
  const [lowest] = [...priced].sort((a, b) => a.after.amount - b.after.amount);
  return lowest ? { ...lowest, from: new Set(priced.map((price) => price.before.amount)).size > 1 } : null;
}

/** Why a chosen product is marked: the lowest price the value does not reach, naming the variant or quantity when only some are. */
export function unreachedMark(product: PricedProduct, value: DiscountValue | null): Readonly<{ price: Money; variant: string | null; minQuantity: number | null }> | null {
  if (!value) return null;
  const unreached = unreachedPrices(product, value);
  const [lowest] = unreached;
  if (!lowest) return null;
  const every = unreached.length === pricesOf(product).length;
  return { price: lowest.price, variant: every || product.variants.length < 2 ? null : lowest.variant, minQuantity: every ? null : lowest.minQuantity };
}
