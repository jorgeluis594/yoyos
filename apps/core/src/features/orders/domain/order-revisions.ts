import { createHash } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { DiscountValue } from "@shared/discounts";
import type { LineDiscounts, ManualDiscount } from "@core/src/features/orders/domain/order";
import type { Result } from "@shared/result";
import type { OrderPart } from "@core/src/features/orders/domain/order-edit";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** Opaque digest of one part of an order as stored. It is a digest, not a counter, because no stored counter exists. */
export type OrderRevision = string & { readonly __brand: "OrderRevision" };
export type OrderRevisions = Readonly<Record<OrderPart, OrderRevision>>;

const revisionPattern = /^[A-Za-z0-9_-]{43}$/;

export function parseOrderRevision(value: unknown): Result<OrderRevision, Readonly<{ code: "INVALID_INPUT"; message: string }>> {
  return typeof value === "string" && revisionPattern.test(value) ? ok(value as OrderRevision) : err({ code: "INVALID_INPUT", message: "Invalid order revision" });
}

/** Money is digested as whole cents and its currency, never as a float string. */
const cents = (money: Money) => [Math.round(money.amount * 100), money.currency];

/** JSON with sorted keys, so the same content always gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const valueDigest = (value: DiscountValue) => value.kind === "percent" ? [value.kind, value.percent] : [value.kind, ...cents(value.amount)];
const manualDigest = (manual: ManualDiscount) => ({ value: valueDigest(manual.value), reason: manual.reason, givenBy: manual.givenBy.userId });
/** What a seller can change or see changed of a line's discounts. The order shares follow from the rest. */
const lineDiscountsDigest = ({ regularUnitPrice, promotion, manual }: LineDiscounts) => ({ regular: cents(regularUnitPrice),
  promotion: promotion ? { id: promotion.id, value: valueDigest(promotion.value) } : null, manual: manual ? manualDigest(manual) : null });

const digest = (part: OrderPart, value: unknown) => createHash("sha256").update(canonical({ part, value })).digest("base64url") as OrderRevision;

/** An order without a day nor a transit time digests exactly as before dispatch days existed, so an edit open on it stays valid. */
function deliveryContent(order: OrderAggregate) {
  const day = order.scheduledDispatchDate ?? null;
  const transitDays = order.deliveryTransitDays ?? null;
  return day === null && transitDays === null ? order.delivery : { delivery: order.delivery, ...day === null ? {} : { day }, ...transitDays === null ? {} : { transitDays } };
}

/**
 * One token per editable part. Payments, totals, stock and fulfillment are excluded on purpose, and so is any copied catalog data
 * (name, attributes, SKU), so a catalog edit or a payment never invalidates an edit in progress.
 */
export function orderRevisions(order: OrderAggregate): OrderRevisions {
  const items = [...order.items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((item) => [item.id, item.variantId, item.quantity, ...cents(item.unitPrice), item.mentionedPrice ? { amount: cents(item.mentionedPrice.amount), units: item.mentionedPrice.units } : null,
      ...item.discounts ? [lineDiscountsDigest(item.discounts)] : []]);
  const orderDiscount = order.discounts?.order;
  const buyer = order.buyer ? { contactId: order.buyer.contactId, name: order.buyer.name, phone: order.buyer.phone } : null;
  // An order without discounts digests exactly as before discounts existed.
  return { items: digest("items", orderDiscount ? { lines: items, order: manualDigest(orderDiscount) } : items), customer: digest("customer", { customerId: order.customerId ?? null, buyer, ...order.billing === null ? {} : { billing: order.billing } }), delivery: digest("delivery", deliveryContent(order)) };
}
