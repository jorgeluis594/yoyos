/** What chat messages do to the discounts of an order: the lines they price, what they must remove and what undoing them gives back. */
import { z } from "zod";
import { priceLine, type FreeDeliveryTerms, type Promotion } from "@shared/discounts";
import { currencies, type Money } from "@shared/money";
import { orderShareOf, regularUnitPriceOf, type BuildOrderError, type ManualDiscount, type OrderItem, type OrderItemId } from "@core/src/features/orders/domain/order";
import { productsAfterDiscounts } from "@core/src/features/orders/domain/order-discounts";
import { deliveryChargeFor, deliveryPaymentOf, orderStateMachine, type OrderAggregate, type OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import type { Result } from "@shared/result";
import { err, ok } from "@shared/functional";
import type { VariantId } from "@core/src/features/products/domain/product";

const uuid = z.uuid();
export const storedMoneySchema = z.strictObject({ amount: z.number().finite().min(0), currency: z.enum(currencies) });
const discountValueSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("percent"), percent: z.number().int().min(1).max(100) }),
  z.strictObject({ kind: z.literal("amount"), amount: storedMoneySchema }),
]);
/** The discounts as stored in a message and in its line snapshots; a mismatch on read is invalid stored data. */
export const storedPromotionSchema = z.strictObject({ id: uuid, name: z.string().min(1), value: discountValueSchema });
export const storedManualDiscountSchema = z.strictObject({ value: discountValueSchema, reason: z.string().nullable(),
  givenBy: z.strictObject({ userId: z.string().min(1), name: z.string() }) });
const storedFreeDeliverySchema = z.strictObject({ id: uuid, name: z.string().min(1), minimum: storedMoneySchema,
  zones: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("all") }), z.strictObject({ kind: z.literal("some"), zoneIds: z.array(uuid) })]) });

/** What a message did to the discounts, stored with it for its undo: what it removed, a lost free delivery included, and the free delivery it won. */
export type DiscountsBefore = Readonly<{
  order: ManualDiscount | null;
  lines: readonly Readonly<{ itemId: OrderItemId; manual: ManualDiscount }>[];
  freeDelivery: FreeDeliveryTerms | null;
  /** The free delivery the message gave the order, which undoing it takes back. */
  freeDeliveryWon?: FreeDeliveryTerms;
}>;

export const discountsBeforeSchema: z.ZodType<DiscountsBefore> = z.strictObject({
  order: storedManualDiscountSchema.nullable(),
  lines: z.array(z.strictObject({ itemId: uuid.transform((value) => value as OrderItemId), manual: storedManualDiscountSchema })),
  freeDelivery: storedFreeDeliverySchema.nullable(),
  freeDeliveryWon: storedFreeDeliverySchema.optional(),
});

/** Item ids are never requested here: the items are rebuilt without adding any. */
const noNewItem = (): OrderItemId => { throw new Error("Rebuilding the items adds none"); };
const rebuild = (order: OrderAggregate, items: readonly OrderItem[]) =>
  orderStateMachine.appendItems({ ...order, items: items as unknown as OrderAggregate["items"] }, [], noNewItem);

/** A line at this regular price with these promotions and this manual discount. A manual one that does not beat the promotion is not kept. */
export function priceMessageLine(item: OrderItem, regular: Money, promotions: readonly Promotion[], manual: ManualDiscount | null): OrderItem {
  const priced = priceLine({ regularUnitPrice: regular, promotions, manual: manual?.value ?? null });
  const applied = priced.applied === "manual" ? manual : null;
  const promotion = priced.promotion ?? item.discounts?.promotion ?? null;
  const line: { -readonly [K in keyof OrderItem]: OrderItem[K] } = { ...item, unitPrice: priced.unitPrice };
  if (promotion || applied) line.discounts = { regularUnitPrice: regular, promotion, manual: applied, orderShare: orderShareOf(item) };
  else delete line.discounts;
  return line;
}

const withoutManual = (item: OrderItem): OrderItem =>
  priceMessageLine(item, regularUnitPriceOf(item), item.discounts?.promotion ? [item.discounts.promotion] : [], null);

/** A manual amount that reaches the price of a line, unless the order already had that discount on that price. */
function reachesChangedPrice(item: OrderItem, before: OrderAggregate): boolean {
  const manual = item.discounts?.manual;
  if (manual?.value.kind !== "amount") return false;
  const { amount } = manual.value.amount;
  const regular = regularUnitPriceOf(item).amount;
  return amount >= regular && !before.items.some((line) => line.discounts?.manual?.value.kind === "amount"
    && line.discounts.manual.value.amount.amount === amount && regularUnitPriceOf(line).amount === regular);
}

const orderDiscountOf = ({ value, reason, givenBy }: ManualDiscount): ManualDiscount => ({ value, reason, givenBy });

/** `order` without its order discount. */
function withoutOrderDiscount(order: OrderAggregate): OrderAggregate {
  const freeDelivery = order.discounts?.freeDelivery ?? null;
  const next: { -readonly [K in keyof OrderAggregate]: OrderAggregate[K] } = { ...order };
  if (freeDelivery) next.discounts = { order: null, freeDelivery };
  else delete next.discounts;
  return next;
}

export type SettledMessageDiscounts = Readonly<{ order: OrderAggregate; removed: DiscountsBefore | null }>;

/**
 * A message is never refused for its discounts: it removes a manual amount that reaches a changed price and, when the products reach 0.00,
 * the order discount first and then the manual product ones. A free delivery the order no longer meets is charged.
 */
export function settleMessageDiscounts(before: OrderAggregate, after: OrderAggregate, offers: readonly FreeDeliveryTerms[]):
  Result<SettledMessageDiscounts, BuildOrderError | OrderDomainError> {
  const removedLines: Array<DiscountsBefore["lines"][number]> = [];
  const strip = (items: readonly OrderItem[], which: (item: OrderItem) => boolean) => items.map((item) => {
    const manual = item.discounts?.manual;
    if (!manual || !which(item)) return item;
    removedLines.push({ itemId: item.id, manual });
    return withoutManual(item);
  });
  let next = rebuild(after, strip(after.items, (item) => reachesChangedPrice(item, before)));
  if (next.success && productsAfterDiscounts(next.data).amount <= 0) next = rebuild(withoutOrderDiscount(next.data), next.data.items);
  if (next.success && productsAfterDiscounts(next.data).amount <= 0) next = rebuild(next.data, strip(next.data.items, () => true));
  if (!next.success) return err(next.error);
  const settled = orderStateMachine.settleFreeDelivery(next.data, offers);
  if (!settled.success) return settled;
  const given = before.discounts?.order;
  const orderRemoved = given && !settled.data.discounts?.order ? orderDiscountOf(given) : null;
  const had = before.discounts?.freeDelivery ?? null;
  const has = settled.data.discounts?.freeDelivery ?? null;
  const swapped = had?.id !== has?.id;
  const lost = swapped ? had : null;
  const won = swapped ? has : null;
  const removed = orderRemoved || removedLines.length > 0 || lost || won
    ? { order: orderRemoved, lines: removedLines, freeDelivery: lost, ...won ? { freeDeliveryWon: won } : {} } : null;
  return ok({ order: settled.data, removed });
}

/**
 * The line whose change row says «se quitaron los descuentos», one of those the message touched: one that lost its own discount, else one
 * it removed, else one it lowered, else the first it changed. Null when the message removed no discount.
 */
export function discountDoubtVariant(before: readonly OrderItem[], after: readonly OrderItem[], removed: DiscountsBefore | null): VariantId | null {
  if (!removed || (!removed.order && removed.lines.length === 0)) return null;
  const was = new Map(before.map((item) => [item.variantId, item]));
  const changed = after.filter((item) => was.get(item.variantId)?.quantity !== item.quantity);
  const lost = changed.find((item) => removed.lines.some((line) => line.itemId === item.id));
  const gone = before.find((item) => !after.some((line) => line.variantId === item.variantId));
  const lowered = changed.find((item) => item.quantity < (was.get(item.variantId)?.quantity ?? 0));
  return (lost ?? gone ?? lowered ?? changed[0])?.variantId ?? null;
}

/**
 * The order with the lines an undo restores and the discounts the message removed: the lines it did not snapshot get their manual discount
 * back, and the order its order discount and free delivery. The free delivery the message won is taken back, and another one the order got later
 * stays. Items and totals are not rebuilt yet.
 */
export function restoreDiscounts(order: OrderAggregate, lines: readonly OrderItem[], snapshotted: ReadonlySet<OrderItemId>, removed: DiscountsBefore | null): OrderAggregate {
  const manualOf = new Map(removed?.lines.map((line) => [line.itemId, line.manual]));
  const items = lines.map((item) => {
    const manual = snapshotted.has(item.id) ? undefined : manualOf.get(item.id);
    return manual ? priceMessageLine(item, regularUnitPriceOf(item), item.discounts?.promotion ? [item.discounts.promotion] : [], manual) : item;
  });
  const given = removed?.order ? { ...removed.order, amount: { amount: 0, currency: order.total.currency } } : null;
  const orderDiscount = order.discounts?.order ?? given;
  const current = order.discounts?.freeDelivery ?? null;
  const takenBack = current !== null && current.id === removed?.freeDeliveryWon?.id;
  const freeDelivery = (takenBack ? null : current) ?? removed?.freeDelivery ?? null;
  const next: { -readonly [K in keyof OrderAggregate]: OrderAggregate[K] } = { ...order, items: items as unknown as OrderAggregate["items"] };
  if (orderDiscount || freeDelivery) next.discounts = { order: orderDiscount, freeDelivery };
  else delete next.discounts;
  // Charged here: settling an order without a free delivery leaves its charge as it is.
  if (takenBack) next.deliveryCharge = deliveryChargeFor(order.deliveryCost, deliveryPaymentOf(order.delivery), order.total.currency);
  return next;
}

/** True when a discount that undoing would restore was changed after the message: a line it snapshotted is checked with its lines. */
export function removedDiscountsMoved(order: OrderAggregate, snapshotted: ReadonlySet<OrderItemId>, removed: DiscountsBefore | null): boolean {
  if (!removed) return false;
  if (removed.order && order.discounts?.order) return true;
  return removed.lines.some(({ itemId }) => {
    if (snapshotted.has(itemId)) return false;
    const line = order.items.find((item) => item.id === itemId);
    return !line || Boolean(line.discounts?.manual);
  });
}
