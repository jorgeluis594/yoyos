import { add, multiply, subtract, type Money } from "@shared/money";
import { discountOnProducts, lineTermsOf, noEditDiscounts, orderDiscountOf, unitPriceWith, type EditDiscounts, type LineTerms, type OrderDiscounts } from "@mobile/features/orders/domain/order-discounts";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";

/** The part of an order line the estimates read; the contract's line satisfies it structurally. */
export type EstimatedItem = Readonly<{ variantId: string; quantity: number; unitPrice: Money; subtotal: Money }>;
/** The part of an order the estimates read. */
export type EstimatedOrder = Readonly<{ deliveryCharge: Money; extraFeeCharge: Money; total: Money; discounts?: OrderDiscounts; deliveryCost?: Money | null;
  delivery?: Readonly<{ method: "store" }> | Readonly<{ method: "home" | "agency"; pricing?: Readonly<{ deliveryPayment?: "prepaid" | "at_destination" | null }> | null }> | null }>;
type OrderItem = EstimatedItem;

/** What each variant of an order costs now, by variant id. Null when the read failed: lines then keep their stored prices. */
export type VariantPricingById = ReadonlyMap<string, VariantPricing>;

/**
 * The unit price the screen shows for a kept line at `quantity`: the resolved price when its variant has tiers now, the stored one otherwise.
 * A line with discounts resolves its regular price and applies them on top. Core decides on save.
 */
export function estimatedUnitPrice(item: OrderItem, quantity: number, pricing: VariantPricingById | null, terms?: LineTerms): Money {
  const stored = terms?.regularUnitPrice ?? item.unitPrice;
  const regular = resolveLineUnitPrice({ kind: "kept", unitPrice: stored, quantity: item.quantity, pricing: pricing?.get(item.variantId) ?? null }, quantity);
  return terms ? unitPriceWith(terms, regular) : regular;
}

/** Unit price times quantity, in the same Money arithmetic core uses; the stored unit price when the product is not representable. */
export function estimatedAmount(item: OrderItem, quantity: number, pricing: VariantPricingById | null, terms?: LineTerms): Money {
  const amount = multiply(estimatedUnitPrice(item, quantity, pricing, terms))(quantity);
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

type EstimatedLine = Readonly<{ item: OrderItem & Readonly<{ id?: string }>; quantity: number }>;
export type OrderEstimate = Readonly<{ items: Money; discount: Money; deliveryCharge: Money; total: Money; freeDelivery: boolean }>;

/**
 * The charge of the delivery for these products: a free delivery the order already has is kept while its minimum is met and otherwise the cost
 * is charged; an order without one keeps its charge, because the phone does not know the offers for it. The zone was already met.
 */
function estimatedOrderDelivery(order: EstimatedOrder, products: Money): Readonly<{ charge: Money; free: boolean }> {
  const kept = order.discounts?.freeDelivery?.terms;
  if (!kept) return { charge: order.deliveryCharge, free: false };
  if (products.amount >= kept.minimum.amount) return { charge: { amount: 0, currency: order.total.currency }, free: true };
  const pricing = order.delivery && "pricing" in order.delivery ? order.delivery.pricing : null;
  return { charge: estimatedDeliveryCharge(order.deliveryCost ?? null, pricing?.deliveryPayment, order.total.currency), free: false };
}

/** The amounts of the lines left, the order discount, the delivery and the extra fee. Null when they cannot be added. */
export function estimateOrder(order: EstimatedOrder, lines: readonly EstimatedLine[], pricing: VariantPricingById | null, edit: EditDiscounts = noEditDiscounts): OrderEstimate | null {
  const currency = order.total.currency;
  let items: Money = { amount: 0, currency };
  for (const { item, quantity } of lines) {
    const sum = add(estimatedAmount(item, quantity, pricing, item.id === undefined ? undefined : lineTermsOf(order, { id: item.id, unitPrice: item.unitPrice }, edit)))(items);
    if (!sum.success) return null;
    items = sum.data;
  }
  const discount = discountOnProducts(orderDiscountOf(order, edit), items);
  const products = subtract(discount)(items);
  if (!products.success) return null;
  const delivery = estimatedOrderDelivery(order, products.data);
  const charges = add(order.extraFeeCharge)(delivery.charge);
  if (!charges.success) return null;
  const total = add(products.data)(charges.data);
  return total.success ? { items, discount, deliveryCharge: delivery.charge, total: total.data, freeDelivery: delivery.free } : null;
}

/** Estimated order total of the lines left with their discounts; the stored total when it cannot be added. */
export function estimatedOrderTotal(order: EstimatedOrder, lines: readonly EstimatedLine[], pricing: VariantPricingById | null, edit?: EditDiscounts): Money {
  return estimateOrder(order, lines, pricing, edit)?.total ?? order.total;
}

export const sameMoney = (left: Money, right: Money) => left.currency === right.currency && Math.round(left.amount * 100) === Math.round(right.amount * 100);
