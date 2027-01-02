import type { Money } from "@shared/money";
import type { CheckoutOrder } from "@core/src/features/orders/domain/checkout";
import { regularUnitPriceOf } from "@core/src/features/orders/domain/order";

/** What the buyer stops paying, from amounts the order already stores. */
export type OrderSavings = Readonly<{
  /** Product reductions and the order discount. */
  beforeDelivery: Money;
  /** The same plus the cost of the delivery the order has, when it is given for free. */
  withDelivery: Money;
}>;

const cents = (money: Money) => BigInt(Math.round(money.amount * 100));

/** Adds stored amounts and never prices anything again: the price by quantity is a price, not a saving. */
export function orderSavings(order: Pick<CheckoutOrder, "items" | "itemsTotal" | "discounts" | "deliveryCost">): OrderSavings {
  const onLines = order.items.reduce((total, item) => total + (cents(regularUnitPriceOf(item)) - cents(item.unitPrice)) * BigInt(item.quantity), 0n);
  const beforeDelivery = onLines + (order.discounts?.order ? cents(order.discounts.order.amount) : 0n);
  // Only a free delivery of the order has a cost the buyer stops paying; pickup and a delivery paid at destination never have one.
  const delivery = order.discounts?.freeDelivery && order.deliveryCost ? cents(order.deliveryCost) : 0n;
  const money = (value: bigint): Money => ({ amount: Number(value) / 100, currency: order.itemsTotal.currency });
  return { beforeDelivery: money(beforeDelivery), withDelivery: money(beforeDelivery + delivery) };
}
