import { add, isCurrency, multiply, type Money } from "@shared/money";
import { err, ok } from "@shared/functional";
import type { DiscountValue, FreeDeliveryTerms, Promotion } from "@shared/discounts";
import { internationalPhonePattern } from "@shared/phone";
import type { Result } from "@shared/result";
export type { CompanyId, UserId } from "@shared/identity";
import type { CompanyId } from "@shared/identity";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

export type OrderId = string & { readonly __brand: "OrderId" };
/** A shift of the register (the `cash-register` feature, which parses it); an order id must not pass for one. */
export type RegisterShiftId = string & { readonly __brand: "RegisterShiftId" };
export type OrderItemId = string & { readonly __brand: "OrderItemId" };
export type PaymentId = string & { readonly __brand: "PaymentId" };
export type ContactId = string & { readonly __brand: "ContactId" };
export type PositiveInteger = number & { readonly __brand: "PositiveInteger" };

export type OrderCustomer = Readonly<{ kind: "general_public" }> | Readonly<{ kind: "contact"; contactId: ContactId; name: string | null; phone: string | null }> | Readonly<{ kind: "buyer"; name: string; phone: string }>;
/** Price the buyer wrote in the chat for an item, in the order currency. Stored for display only: it never changes the unit price. */
export type MentionedPrice = Readonly<{ amount: Money; units: number }>;
export type OrderItem = Readonly<{ id: OrderItemId; variantId: VariantId; productName: string; variantAttributes: Readonly<Record<string, string>>; sku: string | null; quantity: PositiveInteger; unitPrice: Money; subtotal: Money; mentionedPrice?: MentionedPrice | null;
  /** Units already taken out of the variant stock; a line that was just added has 0. */
  stockDeductedQuantity: number;
  /** Absent on a line that entered without any discount; read it through `regularUnitPriceOf` and `orderShareOf`. */
  discounts?: LineDiscounts }>;
export type ManualDiscount = Readonly<{ value: DiscountValue; reason: string | null; givenBy: Readonly<{ userId: string; name: string }> }>;
/** What a request asks: absent leaves the stored one, `null` removes it. */
export type DiscountRequest = Readonly<{ value: DiscountValue; reason: string | null }> | null;
export type DiscountAuthority = "unlimited" | "capped";
/** `unitPrice` is the price charged; `regularUnitPrice` is the one before the product discount and `orderShare` the line's part of the order discount. */
export type LineDiscounts = Readonly<{ regularUnitPrice: Money; promotion: Promotion | null; manual: ManualDiscount | null; orderShare: Money }>;
/** Absent on an order without an order discount or a given delivery. */
export type OrderDiscounts = Readonly<{ order: (ManualDiscount & Readonly<{ amount: Money }>) | null; freeDelivery: FreeDeliveryTerms | null }>;
export type OrderDiscountError =
  | Readonly<{ code: "INVALID_DISCOUNT"; message: string }>
  | Readonly<{ code: "DISCOUNTS_COVER_PRODUCTS"; message: string }>
  /** `given`: a discount was added or raised. `weighs_more`: products were removed or lowered. `maximum` null: no cap is defined. */
  | Readonly<{ code: "SELLER_DISCOUNT_LIMIT"; message: string; cause: "given" | "weighs_more"; maximum: Money | null; discounts: Money }>
  | Readonly<{ code: "FREE_DELIVERY_LOST"; message: string; reason: "minimum" | "option" | "at_destination"; minimum: Money; products: Money; deliveryCharge: Money; total: Money }>;

export const regularUnitPriceOf = (item: Pick<OrderItem, "unitPrice" | "discounts">): Money => item.discounts?.regularUnitPrice ?? item.unitPrice;
export const orderShareOf = (item: Pick<OrderItem, "unitPrice" | "discounts">): Money => item.discounts?.orderShare ?? { amount: 0, currency: item.unitPrice.currency };
export type Order = OrderAggregate;
export type PricedOrder = Pick<Order, "id" | "companyId" | "sellerId" | "createdAt" | "items" | "total"> & Readonly<{ customer: OrderCustomer }>;
export type BuildOrderError = Readonly<{ code: "INVALID_ORDER" | "CURRENCY_MISMATCH"; message: string; item?: number }>;
export type BuildOrderItem = Readonly<Omit<OrderItem, "quantity" | "subtotal" | "stockDeductedQuantity"> & { quantity: number; stockDeductedQuantity?: number }>;
export type BuildOrderInput = Readonly<Omit<PricedOrder, "items" | "total"> & { items: readonly BuildOrderItem[] }>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxTotalCents = 999999999999999;
const maxUnitCents = 99999999999;
const validAmount = (amount: number, maxCents: number, allowZero = false) => {
  if (!Number.isFinite(amount) || amount < 0 || (amount === 0 && !allowZero) || !/^\d+(?:\.\d{1,2})?$/.test(amount.toString())) return false;
  const [whole, fraction = ""] = amount.toString().split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")) <= BigInt(maxCents);
};

/** A discounted line never costs more than its regular price, and its share of the order discount fits in its subtotal. */
function validLineDiscounts(item: BuildOrderItem, subtotal: Money): boolean {
  if (!item.discounts) return true;
  const { regularUnitPrice, orderShare } = item.discounts;
  return regularUnitPrice.currency === item.unitPrice.currency && orderShare.currency === item.unitPrice.currency &&
    validAmount(regularUnitPrice.amount, maxUnitCents) && regularUnitPrice.amount >= item.unitPrice.amount &&
    validAmount(orderShare.amount, maxTotalCents, true) && orderShare.amount <= subtotal.amount;
}

/** A line may cost 0.00 only when a discount took it there; that the order still charges something is checked on the aggregate. */
export function buildOrder(input: BuildOrderInput): Result<PricedOrder, BuildOrderError> {
  if (!uuid.test(input.id) || !uuid.test(input.companyId) || (input.sellerId !== null && !input.sellerId) || !(input.createdAt instanceof Date) || !Number.isFinite(input.createdAt.getTime()) || !input.items.length ||
    !["contact", "buyer", "general_public"].includes(input.customer.kind) ||
    (input.customer.kind === "buyer" && (!input.customer.name.trim() || !internationalPhonePattern.test(input.customer.phone))) ||
    (input.customer.kind === "contact" && (!uuid.test(input.customer.contactId) || (input.customer.name !== null && typeof input.customer.name !== "string")))) {
    return err({ code: "INVALID_ORDER", message: "Invalid order header" });
  }
  const seen = new Set<string>();
  const itemIds = new Set<string>();
  const items: OrderItem[] = [];
  let total: Money | undefined;
  for (const [index, item] of input.items.entries()) {
    if (!uuid.test(item.id) || itemIds.has(item.id) || !uuid.test(item.variantId) || seen.has(item.variantId) || !item.productName.trim() ||
      !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || !isCurrency(item.unitPrice.currency) ||
      !validAmount(item.unitPrice.amount, maxUnitCents, item.discounts !== undefined) || (item.sku !== null && typeof item.sku !== "string") ||
      !item.variantAttributes || Array.isArray(item.variantAttributes) || typeof item.variantAttributes !== "object" ||
      Object.values(item.variantAttributes).some((value) => typeof value !== "string")) {
      return err({ code: "INVALID_ORDER", message: "Invalid order item", item: index });
    }
    seen.add(item.variantId);
    itemIds.add(item.id);
    if (total && total.currency !== item.unitPrice.currency) return err({ code: "CURRENCY_MISMATCH", message: "Order items must use one currency", item: index });
    const subtotal = multiply(item.unitPrice)(item.quantity);
    if (!subtotal.success || !validAmount(subtotal.data.amount, maxTotalCents, item.discounts !== undefined) || !validLineDiscounts(item, subtotal.data)) return err({ code: "INVALID_ORDER", message: "Subtotal exceeds supported range", item: index });
    const nextTotal = total ? add(subtotal.data)(total) : ok(subtotal.data);
    if (!nextTotal.success || !validAmount(nextTotal.data.amount, maxTotalCents, true)) return err({ code: "INVALID_ORDER", message: "Total exceeds supported range", item: index });
    total = nextTotal.data;
    items.push({ ...item, quantity: item.quantity as PositiveInteger, variantAttributes: { ...item.variantAttributes }, unitPrice: { ...item.unitPrice }, subtotal: subtotal.data, mentionedPrice: item.mentionedPrice ?? null, stockDeductedQuantity: item.stockDeductedQuantity ?? 0 });
  }
  return ok({ id: input.id, companyId: input.companyId, sellerId: input.sellerId,
    customer: input.customer.kind === "general_public" ? { kind: "general_public" } : { ...input.customer },
    createdAt: new Date(input.createdAt), items: items as [OrderItem, ...OrderItem[]], total: total! });
}

export function isOrderId(value: string): value is OrderId { return uuid.test(value); }
export function isCompanyId(value: string): value is CompanyId { return uuid.test(value); }
