import type { OrderDiscountsResponse } from "@shared/contracts/order-discounts";
import { orderDiscountAmount, priceLine } from "@shared/discounts";
import { multiply, type Money } from "@shared/money";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";

/** What the seller changed on a marked item in the review: the typed quantity or Quitar. Items without an entry stay as loaded. */
export type Correction = Readonly<{ kind: "quantity"; text: string }> | Readonly<{ kind: "remove" }>;
export type Corrections = Readonly<Record<string, Correction>>;
export type ReviewedItem = Readonly<{ id: string; quantity: number }>;

/** A whole quantity from 1 to 9999, or null. */
export function parseQuantity(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const quantity = Number(trimmed);
  return quantity >= 1 && quantity <= maxOrderLineQuantity ? quantity : null;
}

const without = (corrections: Corrections, itemId: string): Corrections => Object.fromEntries(Object.entries(corrections).filter(([id]) => id !== itemId));

/** Typing the loaded quantity again is no correction. */
export function typeQuantity(corrections: Corrections, item: ReviewedItem, text: string): Corrections {
  return text === String(item.quantity) ? without(corrections, item.id) : { ...corrections, [item.id]: { kind: "quantity", text } };
}
export const removeItem = (corrections: Corrections, itemId: string): Corrections => ({ ...corrections, [itemId]: { kind: "remove" } });
export const keepItem = without;

export const hasCorrections = (corrections: Corrections) => Object.keys(corrections).length > 0;
export const quantityTextOf = (corrections: Corrections, item: ReviewedItem) => {
  const correction = corrections[item.id];
  return correction?.kind === "quantity" ? correction.text : String(item.quantity);
};
export const isRemoved = (corrections: Corrections, itemId: string) => corrections[itemId]?.kind === "remove";

/** Items that would stay in the order: Quitar cannot take the last one. */
export const itemsLeft = (items: readonly ReviewedItem[], corrections: Corrections) => items.filter((item) => !isRemoved(corrections, item.id)).length;

/** The ids of the items whose typed quantity is not valid. */
export const invalidItems = (corrections: Corrections): readonly string[] =>
  Object.entries(corrections).flatMap(([id, correction]) => correction.kind === "quantity" && parseQuantity(correction.text) === null ? [id] : []);

/** The request's corrections: a quantity of 0 removes the item. Null while a typed quantity is invalid. */
export function toRequest(corrections: Corrections): readonly Readonly<{ itemId: string; quantity: number }>[] | null {
  if (invalidItems(corrections).length > 0) return null;
  return Object.entries(corrections).map(([itemId, correction]) => ({ itemId, quantity: correction.kind === "remove" ? 0 : parseQuantity(correction.text)! }));
}

/**
 * After the review reloads, the corrections stay on the items a message did not touch: the item still exists with the quantity it had,
 * and it is not one of the `affected` items the server named.
 */
export function reconcile(corrections: Corrections, previous: readonly ReviewedItem[], next: readonly ReviewedItem[], affected: readonly string[]): Corrections {
  const kept = Object.entries(corrections).filter(([id]) => {
    const before = previous.find((item) => item.id === id);
    const after = next.find((item) => item.id === id);
    return before !== undefined && after !== undefined && before.quantity === after.quantity && !affected.includes(id);
  });
  return Object.fromEntries(kept);
}

/** An item of the review with the stored price the estimate starts from. */
export type PricedItem = ReviewedItem & Readonly<{ variantId: string; unitPrice: Money; subtotal: Money }>;
export type PricingByVariant = Readonly<Record<string, VariantPricing>>;

/** The discounts of the order as the aggregate sends them; absent on an order without any. */
export type ReviewDiscounts = OrderDiscountsResponse;

/** The price of an item at a quantity, with the engine core uses: its regular price, the promotion it stored and, unless `removing`, the discount given by hand. */
function priceAt(item: PricedItem, quantity: number, pricing: PricingByVariant, discounts: ReviewDiscounts | undefined, removing: boolean): Money {
  const stored = discounts?.lines.find((line) => line.itemId === item.id);
  const regularUnitPrice = resolveLineUnitPrice({ kind: "kept", unitPrice: stored?.regularUnitPrice ?? item.unitPrice, quantity: item.quantity, pricing: pricing[item.variantId] ?? null }, quantity);
  return priceLine({ regularUnitPrice, promotions: stored?.promotion ? [stored.promotion] : [], manual: removing ? null : stored?.manual?.value ?? null }).unitPrice;
}

/**
 * What a changed item shows: its resolved unit price (a variant with volume prices now) and the amount for the quantity. `removing` takes its manual discount out.
 * Null while nothing changes the item or its typed quantity is not valid.
 */
export function correctedLine(item: PricedItem, corrections: Corrections, pricing: PricingByVariant, discounts?: ReviewDiscounts, removing = false): Readonly<{ unitPrice: Money; subtotal: Money }> | null {
  const correction = corrections[item.id];
  const losesDiscount = removing && Boolean(discounts?.lines.find((line) => line.itemId === item.id)?.manual);
  if (correction?.kind === "remove" || (!correction && !losesDiscount)) return null;
  const quantity = correction ? parseQuantity(correction.text) : item.quantity;
  if (quantity === null) return null;
  const unitPrice = priceAt(item, quantity, pricing, discounts, removing);
  const subtotal = multiply(unitPrice)(quantity);
  return subtotal.success ? { unitPrice, subtotal: subtotal.data } : null;
}

/** The order's delivery, to charge again a free delivery whose minimum the corrected products no longer reach. */
export type ReviewDelivery = Readonly<{ cost: Money | null; atDestination: boolean }>;

/** The review's «Total» with the corrections applied: each corrected item swaps its stored amount for the estimated one; a removed item leaves. The stored total is what counts after confirming. */
export function estimatedTotal(total: Money, items: readonly PricedItem[], corrections: Corrections, pricing: PricingByVariant, discounts?: ReviewDiscounts, delivery?: ReviewDelivery, removing = false): Money {
  if (!hasCorrections(corrections) && !removing) return total;
  const cents = (money: Money) => Math.round(money.amount * 100);
  let before = 0;
  let after = 0;
  for (const item of items) {
    before += cents(item.subtotal);
    if (!isRemoved(corrections, item.id)) after += cents((correctedLine(item, corrections, pricing, discounts, removing) ?? item).subtotal);
  }
  const orderDiscount = discounts?.order;
  const taken = orderDiscount && !removing ? cents(orderDiscountAmount(orderDiscount.value, { amount: after / 100, currency: total.currency })) : 0;
  const products = after - taken;
  const free = discounts?.freeDelivery;
  const charged = free && delivery?.cost && !delivery.atDestination && products < cents(free.terms.minimum) ? cents(delivery.cost) : 0;
  return { amount: (cents(total) - (before - (orderDiscount ? cents(orderDiscount.amount) : 0)) + products + charged) / 100, currency: total.currency };
}
