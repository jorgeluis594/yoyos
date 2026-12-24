/** Discount engine shared by core, web and mobile. Pure: no transport schema, no app imports, `today` comes as an argument. */

import Decimal from "decimal.js";
import type { Money } from "@shared/money";

export type DiscountValue = Readonly<{ kind: "percent"; percent: number }> | Readonly<{ kind: "amount"; amount: Money }>;
/** Calendar days (YYYY-MM-DD) in the sales time zone, both included; `endsOn` null never ends. */
export type DiscountPeriod = Readonly<{ startsOn: string; endsOn: string | null; switchedOff: boolean }>;
export type DiscountState = "scheduled" | "active" | "off" | "ended";
export type Promotion = Readonly<{ id: string; name: string; value: DiscountValue }>;
export type FreeDeliveryTerms = Readonly<{
  id: string;
  name: string;
  minimum: Money;
  zones: Readonly<{ kind: "all" }> | Readonly<{ kind: "some"; zoneIds: readonly string[] }>;
}>;
export type PricedLine = Readonly<{
  regularUnitPrice: Money;
  unitPrice: Money;
  /** The promotion that takes off the most, also when a manual discount wins; null when none applies. */
  promotion: Promotion | null;
  applied: "none" | "promotion" | "manual";
}>;

const Exact = Decimal.clone({ precision: 400 });
const decimalOf = (amount: number) => new Exact(amount.toString());
/** Half up, to cents. `shared/money.ts` truncates, so discounts round here. */
const halfUp = (value: Decimal) => value.toDecimalPlaces(2, Exact.ROUND_HALF_UP).toNumber();

/** The one place that decides a discount's state. `today` is a calendar day. */
export function discountState(period: DiscountPeriod, today: string): DiscountState {
  if (period.endsOn !== null && period.endsOn < today) return "ended";
  if (period.switchedOff) return "off";
  return period.startsOn > today ? "scheduled" : "active";
}

/** The price one unit costs with this value, rounded half up; it may be zero or less. */
function reducedUnitPrice(regular: Money, value: DiscountValue): number | null {
  if (value.kind === "percent") return halfUp(decimalOf(regular.amount).times(100 - value.percent).div(100));
  return value.amount.currency === regular.currency ? halfUp(decimalOf(regular.amount).minus(decimalOf(value.amount.amount))) : null;
}

/** Null where the promotion does not apply: it would reach the price, round it to zero or take nothing off. */
export function promotionPrice(regular: Money, promotion: Promotion): Money | null {
  const amount = reducedUnitPrice(regular, promotion.value);
  return amount === null || amount <= 0 || amount >= regular.amount ? null : { amount, currency: regular.currency };
}

/** The largest reduction wins and discounts never add up; a tie is the promotion's. A manual discount may leave the line at zero. */
export function priceLine({ regularUnitPrice, promotions, manual }: Readonly<{
  regularUnitPrice: Money;
  promotions: readonly Promotion[];
  manual: DiscountValue | null;
}>): PricedLine {
  let best: Readonly<{ promotion: Promotion; price: Money }> | null = null;
  for (const promotion of promotions) {
    const price = promotionPrice(regularUnitPrice, promotion);
    if (price === null) continue;
    if (best === null || price.amount < best.price.amount || (price.amount === best.price.amount && promotion.id < best.promotion.id))
      best = { promotion, price };
  }
  const promotion = best?.promotion ?? null;
  const promoted = best?.price ?? regularUnitPrice;
  const manualAmount = manual === null ? null : reducedUnitPrice(regularUnitPrice, manual);
  if (manualAmount !== null && Math.max(manualAmount, 0) < promoted.amount)
    return { regularUnitPrice, unitPrice: { amount: Math.max(manualAmount, 0), currency: regularUnitPrice.currency }, promotion, applied: "manual" };
  return { regularUnitPrice, unitPrice: promoted, promotion, applied: best === null ? "none" : "promotion" };
}

/** What an order discount takes off the products, never more than them. An amount of another currency takes nothing off. */
export function orderDiscountAmount(value: DiscountValue, products: Money): Money {
  const taken = value.kind === "percent" ? halfUp(decimalOf(products.amount).times(value.percent).div(100))
    : value.amount.currency === products.currency ? value.amount.amount : 0;
  return { amount: Math.min(taken, products.amount), currency: products.currency };
}

/** Splits the order discount among the lines in proportion to their subtotals: largest remainder, ties by position. The shares add up to it. */
export function spreadOrderDiscount(amount: Money, subtotals: readonly Money[]): readonly Money[] {
  const cents = subtotals.map((subtotal) => decimalOf(subtotal.amount).times(100).round());
  const total = cents.reduce((sum, value) => sum.plus(value), new Exact(0));
  const spread = Exact.min(decimalOf(amount.amount).times(100).round(), total);
  // The remainder of an integer division, not the decimals of a quotient: all share the denominator `total`, so ties compare as equal.
  const products = cents.map((value) => spread.times(value));
  const shares = products.map((product) => total.isZero() ? new Exact(0) : product.dividedToIntegerBy(total));
  let left = spread.minus(shares.reduce((sum, value) => sum.plus(value), new Exact(0))).toNumber();
  const byRemainder = products.map((product, index) => ({ index, remainder: total.isZero() ? new Exact(0) : product.mod(total) }))
    .sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    shares[index] = shares[index].plus(1);
    left -= 1;
  }
  return shares.map((share) => ({ amount: share.div(100).toNumber(), currency: amount.currency }));
}

function meets(offer: FreeDeliveryTerms, products: Money, zoneId: string | null): boolean {
  const inZone = offer.zones.kind === "all" || (zoneId !== null && offer.zones.zoneIds.includes(zoneId));
  return inZone && offer.minimum.currency === products.currency && products.amount >= offer.minimum.amount;
}

/**
 * The free delivery an order gets, only for a prepaid cost above zero: `kept` while its minimum and zone are met,
 * otherwise the offer with the lowest minimum among those met, ties by id.
 */
export function freeDeliveryFor({ offers, kept, products, zoneId, cost, payment }: Readonly<{
  offers: readonly FreeDeliveryTerms[];
  kept: FreeDeliveryTerms | null;
  /** The products after every discount. */
  products: Money;
  zoneId: string | null;
  cost: Money | null;
  payment: "prepaid" | "at_destination";
}>): FreeDeliveryTerms | null {
  if (payment !== "prepaid" || cost === null || cost.amount <= 0) return null;
  if (kept !== null && meets(kept, products, zoneId)) return kept;
  const met = offers.filter((offer) => meets(offer, products, zoneId))
    .sort((a, b) => a.minimum.amount - b.minimum.amount || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return met[0] ?? null;
}

/**
 * The most a seller with a cap of `percent` may give on these lines, measured on their regular prices, half up to cents.
 * The lines of an order are never empty.
 */
export function discountMaximum(percent: number, lines: readonly Readonly<{ regularUnitPrice: Money; quantity: number }>[]): Money {
  const first = lines[0];
  if (!first) throw new Error("A discount maximum needs at least one line");
  const base = lines.reduce((sum, line) => sum.plus(decimalOf(line.regularUnitPrice.amount).times(line.quantity)), new Exact(0));
  return { amount: halfUp(base.times(percent).div(100)), currency: first.regularUnitPrice.currency };
}
