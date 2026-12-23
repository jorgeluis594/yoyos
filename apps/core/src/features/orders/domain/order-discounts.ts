/** The discounts a person gives: on lines, on the order, the sellers' cap and the free delivery an edit can lose. */
import { discountMaximum, orderDiscountAmount, priceLine, type DiscountValue, type Promotion } from "@shared/discounts";
import { err, ok } from "@shared/functional";
import { subtract, type Currency, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import { orderShareOf, regularUnitPriceOf, type DiscountAuthority, type DiscountRequest, type ManualDiscount, type OrderDiscountError, type OrderItem } from "@core/src/features/orders/domain/order";
import { deliveryPaymentOf, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** The person who saves: who a new or changed discount is from. A client never sends it. */
export type DiscountAuthor = ManualDiscount["givenBy"];

const invalid = () => err({ code: "INVALID_DISCOUNT" as const, message: "Invalid discount" });
const covers = () => err({ code: "DISCOUNTS_COVER_PRODUCTS" as const, message: "The discounts cover all the products" });

const sameValue = (a: DiscountValue, b: DiscountValue) => a.kind === "percent"
  ? b.kind === "percent" && a.percent === b.percent
  : b.kind === "amount" && a.amount.amount === b.amount.amount && a.amount.currency === b.amount.currency;

function validValue(value: DiscountValue, maxPercent: number, currency: Currency): boolean {
  return value.kind === "percent" ? Number.isInteger(value.percent) && value.percent >= 1 && value.percent <= maxPercent
    : value.amount.currency === currency && value.amount.amount > 0;
}

/** The discount asked over the stored one: the same value keeps who gave it, another takes the person who saves. */
function requestedDiscount(stored: ManualDiscount | null, request: DiscountRequest | undefined, author: DiscountAuthor): ManualDiscount | null {
  if (request === undefined) return stored;
  if (request === null) return null;
  return { value: request.value, reason: request.reason, givenBy: stored && sameValue(stored.value, request.value) ? stored.givenBy : author };
}

/**
 * A line with its regular price, the promotions that reach it and the manual discount asked or stored. A manual discount that does not beat
 * the promotion is not stored. A promotion the line already has stays stored while it does not apply at the price of its quantity; a line left
 * without discounts carries none. The line's subtotal follows when its order recalculates.
 */
export function discountLine(item: OrderItem, input: Readonly<{ regular: Money; promotions: readonly Promotion[]; request?: DiscountRequest; author: DiscountAuthor }>):
  Result<OrderItem, Extract<OrderDiscountError, { code: "INVALID_DISCOUNT" | "DISCOUNTS_COVER_PRODUCTS" }>> {
  const { regular, promotions, request, author } = input;
  const stored = item.discounts?.manual ?? null;
  const manual = requestedDiscount(stored, request, author);
  if (manual) {
    const given = !stored || !sameValue(stored.value, manual.value);
    if (given) {
      if (!validValue(manual.value, 100, regular.currency) || (manual.value.kind === "amount" && manual.value.amount.amount > regular.amount)) return invalid();
    } else if (manual.value.kind === "amount" && regular.amount !== regularUnitPriceOf(item).amount && manual.value.amount.amount >= regular.amount) return covers();
  }
  const priced = priceLine({ regularUnitPrice: regular, promotions, manual: manual?.value ?? null });
  const applied = priced.applied === "manual" ? manual : null;
  const line: { -readonly [K in keyof OrderItem]: OrderItem[K] } = { ...item, unitPrice: priced.unitPrice, subtotal: priced.unitPrice };
  const promotion = priced.promotion ?? item.discounts?.promotion ?? null;
  if (promotion || applied) line.discounts = { regularUnitPrice: regular, promotion, manual: applied, orderShare: orderShareOf(item) };
  else delete line.discounts;
  return ok(line);
}

/** True when the line already has what is asked, or what is asked would not be stored. */
export function isLineDiscountApplied(item: OrderItem, request: DiscountRequest | undefined): boolean {
  if (request === undefined) return true;
  const stored = item.discounts?.manual ?? null;
  if (request === null) return stored === null;
  if (stored) return sameValue(stored.value, request.value) && stored.reason === request.reason;
  const regular = regularUnitPriceOf(item);
  const promotion = item.discounts?.promotion;
  return validValue(request.value, 100, regular.currency) &&
    priceLine({ regularUnitPrice: regular, promotions: promotion ? [promotion] : [], manual: request.value }).applied !== "manual";
}

export function isOrderDiscountApplied(order: Pick<OrderAggregate, "discounts" | "itemsTotal">, request: DiscountRequest | undefined): boolean {
  if (request === undefined) return true;
  const stored = order.discounts?.order ?? null;
  if (request === null) return stored === null;
  if (stored) return sameValue(stored.value, request.value) && stored.reason === request.reason;
  return validValue(request.value, 99, order.itemsTotal.currency) && orderDiscountAmount(request.value, order.itemsTotal).amount === 0;
}

/** The order with the order discount asked. Its amount and the lines' shares are recalculated by the next rebuild of the items. */
export function withRequestedOrderDiscount(order: OrderAggregate, request: DiscountRequest | undefined, author: DiscountAuthor):
  Result<OrderAggregate, Extract<OrderDiscountError, { code: "INVALID_DISCOUNT" }>> {
  if (request === undefined) return ok(order);
  const currency = order.itemsTotal.currency;
  const stored = order.discounts?.order ?? null;
  const freeDelivery = order.discounts?.freeDelivery ?? null;
  if (request !== null && !validValue(request.value, 99, currency)) return invalid();
  const asked = requestedDiscount(stored, request, author);
  const next: { -readonly [K in keyof OrderAggregate]: OrderAggregate[K] } = { ...order };
  if (asked) next.discounts = { order: { ...asked, amount: stored?.amount ?? { amount: 0, currency } }, freeDelivery };
  else if (freeDelivery) next.discounts = { order: null, freeDelivery };
  else delete next.discounts;
  return ok(next);
}

/** The products after every discount. */
export function productsAfterDiscounts(order: Pick<OrderAggregate, "itemsTotal" | "discounts">): Money {
  const discount = order.discounts?.order;
  if (!discount) return order.itemsTotal;
  const products = subtract(discount.amount)(order.itemsTotal);
  if (!products.success) throw new Error("Order discount currency differs from the order");
  return products.data;
}

/** Something must be left to charge for the products. */
export function checkProductsCharged(order: Pick<OrderAggregate, "itemsTotal" | "discounts">) {
  return productsAfterDiscounts(order).amount > 0 ? ok(null) : covers();
}

type DiscountedOrder = Pick<OrderAggregate, "items" | "itemsTotal" | "discounts">;
/** The cap compares in hundredths of a cent, as whole numbers: a percentage of a whole-cent amount is exact there. */
const cents = (money: Money) => BigInt(Math.round(money.amount * 100));
const sum = (values: readonly bigint[]) => values.reduce((total, value) => total + value, 0n);
const regularBase = (order: DiscountedOrder) => sum(order.items.map((item) => cents(regularUnitPriceOf(item)) * BigInt(item.quantity)));

/** What the manual product discounts take off, a percentage at its exact value and an amount in cents. */
function lineManualTaken(order: DiscountedOrder): bigint {
  return sum(order.items.map((item) => {
    const manual = item.discounts?.manual;
    if (!manual) return 0n;
    const regular = cents(regularUnitPriceOf(item));
    const amount = manual.value.kind === "amount" ? cents(manual.value.amount) : 0n;
    const unit = manual.value.kind === "percent" ? regular * BigInt(manual.value.percent) : 100n * (amount < regular ? amount : regular);
    return unit * BigInt(item.quantity);
  }));
}

function orderManualTaken(order: DiscountedOrder): bigint {
  const discount = order.discounts?.order;
  if (!discount) return 0n;
  return discount.value.kind === "percent" ? cents(order.itemsTotal) * BigInt(discount.value.percent) : 100n * cents(discount.amount);
}

const manualTaken = (order: DiscountedOrder) => lineManualTaken(order) + orderManualTaken(order);

/** Against the larger of the exact maximum and the maximum in cents, so rounding never refuses a percentage equal to the cap. */
function withinCap(order: DiscountedOrder, percent: number): boolean {
  const exact = regularBase(order) * BigInt(percent);
  const inCents = ((exact + 50n) / 100n) * 100n;
  return manualTaken(order) <= (exact > inCents ? exact : inCents);
}

/** A manual discount was added, or its value takes off more than the stored one at the same regular price. */
function addedOrRaised(before: DiscountedOrder | null, after: DiscountedOrder): boolean {
  const lines = after.items.some((item) => {
    const manual = item.discounts?.manual;
    if (!manual) return false;
    const stored = before?.items.find((line) => line.variantId === item.variantId)?.discounts?.manual;
    if (!stored) return true;
    const regular = regularUnitPriceOf(item);
    const price = (value: DiscountValue) => priceLine({ regularUnitPrice: regular, promotions: [], manual: value }).unitPrice.amount;
    return price(manual.value) < price(stored.value);
  });
  const order = after.discounts?.order;
  if (!order) return lines;
  const stored = before?.discounts?.order;
  return lines || !stored || orderDiscountAmount(order.value, after.itemsTotal).amount > orderDiscountAmount(stored.value, after.itemsTotal).amount;
}

/** Products were removed or lowered and the discounts weigh more on what is left; an unchanged percentage on the order does not count. */
function weighsMoreAfterRemoval(before: DiscountedOrder, after: DiscountedOrder): boolean {
  const lowered = before.items.some((item) => (after.items.find((line) => line.variantId === item.variantId)?.quantity ?? 0) < item.quantity);
  if (!lowered) return false;
  const stored = before.discounts?.order?.value;
  const asked = after.discounts?.order?.value;
  const taken = stored?.kind === "percent" && asked && sameValue(stored, asked) ? lineManualTaken : manualTaken;
  return taken(after) * regularBase(before) > taken(before) * regularBase(after);
}

/**
 * The sellers' cap over the order as it would be saved; `percent` null is no cap defined, so nothing may be given. An order already above it
 * only refuses a discount added or raised, or products removed or lowered that make the discounts weigh more. `before` null is a new order.
 */
export function checkDiscountCap({ before, after, authority, percent }: Readonly<{ before: DiscountedOrder | null; after: DiscountedOrder;
  authority: DiscountAuthority; percent: number | null }>): Result<null, Extract<OrderDiscountError, { code: "SELLER_DISCOUNT_LIMIT" }>> {
  if (authority === "unlimited" || withinCap(after, percent ?? 0)) return ok(null);
  const given = addedOrRaised(before, after);
  if (before && !withinCap(before, percent ?? 0) && !given && !weighsMoreAfterRemoval(before, after)) return ok(null);
  const currency = after.itemsTotal.currency;
  const lines = after.items.map((item) => ({ regularUnitPrice: regularUnitPriceOf(item), quantity: item.quantity }));
  const onLines = sum(after.items.map((item) => item.discounts?.manual ? (cents(regularUnitPriceOf(item)) - cents(item.unitPrice)) * BigInt(item.quantity) : 0n));
  const onOrder = after.discounts?.order ? cents(after.discounts.order.amount) : 0n;
  return err({ code: "SELLER_DISCOUNT_LIMIT", message: "The discounts pass the seller's maximum", cause: given ? "given" : "weighs_more",
    maximum: percent === null ? null : discountMaximum(percent, lines), discounts: { amount: Number(onLines + onOrder) / 100, currency } });
}

/** Whether an order can carry any manual discount, so the cap needs to be read. */
export const hasManualDiscounts = (order: Pick<OrderAggregate, "items" | "discounts">) =>
  Boolean(order.discounts?.order) || order.items.some((item) => item.discounts?.manual);

type FreeDeliveryLoss = Extract<OrderDiscountError, { code: "FREE_DELIVERY_LOST" }>;

/**
 * What a change to an order takes away: the free delivery it had, when it now has none and either Yoyos charges or the buyer
 * pays the courier. A change to store pickup, or to a delivery that costs nothing whoever it is paid to, loses nothing.
 */
export function freeDeliveryLossOf(previous: OrderAggregate, changed: OrderAggregate): FreeDeliveryLoss | null {
  const kept = previous.discounts?.freeDelivery;
  if (!kept || changed.discounts?.freeDelivery) return null;
  const atDestination = deliveryPaymentOf(changed.delivery) === "at_destination";
  // Paid at destination, Yoyos charges nothing: what the buyer pays the courier is the cost, unknown while unpriced.
  const free = atDestination ? changed.deliveryCost?.amount === 0 : changed.deliveryCharge.amount === 0;
  if (free) return null;
  const products = productsAfterDiscounts(changed);
  const reason = atDestination ? "at_destination" : products.amount < kept.minimum.amount ? "minimum" : "option";
  return { code: "FREE_DELIVERY_LOST", message: "The change loses the free delivery", reason, minimum: kept.minimum, products,
    deliveryCharge: changed.deliveryCharge, total: changed.total };
}
