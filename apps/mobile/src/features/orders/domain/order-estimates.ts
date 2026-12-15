import { add, multiply, type Money } from "@shared/money";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";

/** The part of an order line the estimates read; the contract's line satisfies it structurally. */
export type EstimatedItem = Readonly<{ variantId: string; quantity: number; unitPrice: Money; subtotal: Money }>;
/** The part of an order the estimates read. */
export type EstimatedOrder = Readonly<{ deliveryCharge: Money; extraFeeCharge: Money; total: Money }>;
type OrderItem = EstimatedItem;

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

/** What the business would charge for a quoted delivery: its price, or nothing when the buyer pays the courier at destination. Core decides on save. */
export function estimatedDeliveryCharge(price: Money | null, deliveryPayment: "prepaid" | "at_destination" | null | undefined, currency: Money["currency"]): Money {
  return price === null || deliveryPayment === "at_destination" ? { amount: 0, currency } : price;
}

/** What the business would collect of a quoted extra fee: its amount when prepaid, nothing when absent or paid at destination. Mirrors core's `extraFeeChargeFor`. */
export function estimatedExtraFeeCharge(extraFee: Readonly<{ amount: Money; payment: "prepaid" | "at_destination" }> | null | undefined, currency: Money["currency"]): Money {
  return extraFee && extraFee.payment === "prepaid" ? extraFee.amount : { amount: 0, currency };
}

/** Estimated order total: the estimated amounts of the lines left plus the delivery charge and the extra fee charge. */
export function estimatedOrderTotal(order: EstimatedOrder, lines: readonly Readonly<{ item: OrderItem; quantity: number }>[], pricing: VariantPricingById | null): Money {
  const charges = add(order.extraFeeCharge)(order.deliveryCharge);
  if (!charges.success) return order.total;
  let total: Money = charges.data;
  for (const line of lines) {
    const sum = add(estimatedAmount(line.item, line.quantity, pricing))(total);
    if (!sum.success) return order.total;
    total = sum.data;
  }
  return total;
}

export const sameMoney = (left: Money, right: Money) => left.currency === right.currency && Math.round(left.amount * 100) === Math.round(right.amount * 100);
