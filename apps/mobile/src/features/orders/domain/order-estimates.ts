import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { add, multiply, type Money } from "@shared/money";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";

type OrderItem = OrderAggregateResponse["items"][number];

/** What each variant of an order costs now, by variant id. Null when the read failed: lines then keep their stored prices. */
export type VariantPricingById = ReadonlyMap<string, VariantPricing>;

/** The unit price the screen shows for a kept line at `quantity`: the resolved price when its variant has tiers now, the stored one otherwise. Core decides on save. */
export function estimatedUnitPrice(item: OrderItem, quantity: number, pricing: VariantPricingById | null): Money {
  return resolveLineUnitPrice({ kind: "kept", unitPrice: item.unitPrice, quantity: item.quantity, pricing: pricing?.get(item.variantId) ?? null }, quantity);
}

/** Unit price times quantity, in the same Money arithmetic core uses; the stored unit price when the product is not representable. */
export function estimatedAmount(item: OrderItem, quantity: number, pricing: VariantPricingById | null): Money {
  const amount = multiply(estimatedUnitPrice(item, quantity, pricing))(quantity);
  return amount.success ? amount.data : item.subtotal;
}

/** Estimated order total: the estimated amounts of the lines left plus the delivery charge. */
export function estimatedOrderTotal(order: OrderAggregateResponse, lines: readonly Readonly<{ item: OrderItem; quantity: number }>[], pricing: VariantPricingById | null): Money {
  let total: Money = order.deliveryCharge;
  for (const line of lines) {
    const sum = add(estimatedAmount(line.item, line.quantity, pricing))(total);
    if (!sum.success) return order.total;
    total = sum.data;
  }
  return total;
}

export const sameMoney = (left: Money, right: Money) => left.currency === right.currency && Math.round(left.amount * 100) === Math.round(right.amount * 100);
