import type { FreeDeliveryTerms } from "@shared/discounts";
import type { Money } from "@shared/money";

/** What the buyer stops paying, from amounts the order already stores. */
export type OrderSavings = Readonly<{
  /** Product reductions and the order discount. */
  beforeDelivery: Money;
  /** The same plus the cost of the delivery the order has, when it is given for free. */
  withDelivery: Money;
}>;

/** What it reads of an order. Declared here: `checkout.ts` imports this module, so importing its types would close a cycle. */
type SavedOrder = Readonly<{
  items: readonly Readonly<{ unitPrice: Money; quantity: number; discounts?: Readonly<{ regularUnitPrice: Money }> }>[];
  itemsTotal: Money;
  discounts?: Readonly<{ order: Readonly<{ amount: Money }> | null; freeDelivery: FreeDeliveryTerms | null }>;
  deliveryCost: Money | null;
}>;

const cents = (money: Money) => BigInt(Math.round(money.amount * 100));

/** Adds stored amounts and never prices anything again: the price by quantity is a price, not a saving. */
export function orderSavings(order: SavedOrder): OrderSavings {
  const onLines = order.items.reduce((total, item) => total + (cents(item.discounts?.regularUnitPrice ?? item.unitPrice) - cents(item.unitPrice)) * BigInt(item.quantity), 0n);
  const beforeDelivery = onLines + (order.discounts?.order ? cents(order.discounts.order.amount) : 0n);
  // Only a free delivery of the order has a cost the buyer stops paying; pickup and a delivery paid at destination never have one.
  const delivery = order.discounts?.freeDelivery && order.deliveryCost ? cents(order.deliveryCost) : 0n;
  const money = (value: bigint): Money => ({ amount: Number(value) / 100, currency: order.itemsTotal.currency });
  return { beforeDelivery: money(beforeDelivery), withDelivery: money(beforeDelivery + delivery) };
}
