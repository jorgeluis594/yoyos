import type { OrderBilling } from "@shared/orders-billing";
import { err, ok } from "@shared/functional";
import { sameOptionalMoney, type Money } from "@shared/money";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import type { Result } from "@shared/result";
import type { BuyerData } from "@core/src/features/orders/domain/checkout";
import type { CustomerDocument, CustomerId } from "@core/src/features/customers/domain/customer";
import { regularUnitPriceOf, type BuildOrderError, type DiscountRequest, type OrderDiscountError, type OrderItem, type OrderItemId, type PositiveInteger } from "@core/src/features/orders/domain/order";
import { checkProductsCharged, discountLine, isLineDiscountApplied, isOrderDiscountApplied, withRequestedOrderDiscount, type DiscountAuthor } from "@core/src/features/orders/domain/order-discounts";
import type { Promotion } from "@shared/discounts";
import type { SellableVariant } from "@core/src/features/orders/domain/catalog-order";
import type { DispatchRequest } from "@core/src/features/orders/domain/delivery-dispatch";
import { orderStateMachine, parseDeliverySnapshot, type AgencyRecipient, type DeliveryAuthor, type OrderAggregate, type OrderDomainError, type RatedDeliverySelection, type Recipient } from "@core/src/features/orders/domain/order-state-machine";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";

/** The parts of an order that the conflict and lock rules are scoped to. */
export type OrderPart = "items" | "customer" | "delivery";

/** Row changes of an order's items: items are compared by id, and a replaced variant is a removed item plus an added one. */
export type OrderItemChanges = Readonly<{ added: readonly OrderItem[]; updated: readonly OrderItem[]; removedItemIds: readonly OrderItemId[] }>;

/** A seller edit line quantity: `PositiveInteger` has no upper bound and this one has. */
export type OrderLineQuantity = number & { readonly __brand: "OrderLineQuantity" };
/** `discount` absent keeps the stored one and `null` removes it. */
export type OrderLineRequest = Readonly<{ variantId: VariantId; quantity: OrderLineQuantity; discount?: DiscountRequest }>;

export function parseOrderLineQuantity(value: unknown): Result<OrderLineQuantity, OrderDomainError> {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= maxOrderLineQuantity ? ok(value as OrderLineQuantity)
    : err({ code: "INVALID_ORDER", message: `Quantity must be a whole number from 1 to ${maxOrderLineQuantity}` });
}

/** Only the fields that can change without a new quote, one variant per method, so the agency document rule is part of the type. */
export type DeliveryAmendment =
  | Readonly<{ method: "home"; recipient: Recipient; address: string; instructions: string | null }>
  | Readonly<{ method: "agency"; recipient: AgencyRecipient }>
  | Readonly<{ method: "store"; recipient: Recipient }>;
/** `replace` always quotes again; `amend` keeps the stored pricing. */
export type DeliveryEdit =
  | Readonly<{ kind: "replace"; selection: RatedDeliverySelection; expectedPrice: Money | null }>
  | Readonly<{ kind: "amend"; amendment: DeliveryAmendment }>;

/**
 * What Editar cliente does with the order's customer link. Absent: correct the current customer (or resolve one on an order without it).
 * `existing`: pick, Cambiar cliente or Cambiar a. `new`: Nuevo cliente, with its optional personal document.
 */
export type EditCustomerTarget =
  | Readonly<{ kind: "existing"; customerId: CustomerId }>
  | Readonly<{ kind: "new"; document: CustomerDocument | null }>;

/** The final state per part that a seller asks for. A part that is absent is not touched. */
export type OrderEditParts = Readonly<{
  items?: Readonly<{ lines: readonly OrderLineRequest[]; orderDiscount?: DiscountRequest }>;
  /** `billing` absent leaves the stored billing data as it is. */
  customer?: Readonly<{ value: BuyerData | null; billing?: OrderBilling | null; target?: EditCustomerTarget }>;
  /** Without `change` only the dispatch day moves, on an order with or without a delivery. */
  delivery?: Readonly<{ change?: DeliveryEdit; dispatch?: DispatchRequest }>;
}>;
/** `lookup`: new and raised lines, which must be sellable. `repriced`: kept lines whose quantity is lowered, which only need their current pricing. */
export type ItemsPlan = Readonly<{ lookup: readonly VariantId[]; repriced: readonly VariantId[] }>;
export type VariantNotFound = Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>;
export type CustomerRequired = Readonly<{ code: "CUSTOMER_REQUIRED"; message: string }>;

/** What an edit needs to price its lines besides the catalog. */
export type EditDiscounts = Readonly<{
  author: DiscountAuthor;
  orderDiscount?: DiscountRequest;
  /** The products of the stored and requested variants, read when the edit adds one. */
  productIds: ReadonlyMap<VariantId, ProductId>;
  /** The active promotions of the products that were not in the order. */
  promotions: ReadonlyMap<ProductId, readonly Promotion[]>;
}>;
const noDiscounts: EditDiscounts = { author: { userId: "", name: "" }, productIds: new Map(), promotions: new Map() };

const failure = (code: Exclude<OrderDomainError, { code: "PAYMENT_EXCEEDS_BALANCE" }>["code"], message: string) => err({ code, message });

/** The stored `variantId → quantity` map must equal the requested one, so a request that repeats a variant is never applied. */
function isItemsApplied(order: OrderAggregate, { lines, orderDiscount }: NonNullable<OrderEditParts["items"]>): boolean {
  const requested = new Map(lines.map((line) => [line.variantId, line]));
  return requested.size === lines.length && requested.size === order.items.length && isOrderDiscountApplied(order, orderDiscount) &&
    order.items.every((item) => {
      const line = requested.get(item.variantId);
      return line !== undefined && line.quantity as number === item.quantity && isLineDiscountApplied(item, line.discount);
    });
}

/** Structural comparison, so this module stays free of Node imports and usable from client code. */
function sameRecipient(a: Recipient, b: Recipient): boolean {
  return a.name === b.name && a.phone === b.phone && a.identity.kind === b.identity.kind &&
    (a.identity.kind === "absent" || (b.identity.kind === "document" && a.identity.documentType === b.identity.documentType && a.identity.document === b.identity.document));
}

const sameBilling = (a: OrderBilling | null, b: OrderBilling | null) =>
  a === null || b === null ? a === b : a.documentType === b.documentType && a.number === b.number && a.name === b.name && a.address === b.address;

/** A `new` target is never applied. Otherwise the target customer must be the order's own, besides the copy and billing being equal: an assign is never dropped for equal fields. */
const isCustomerApplied = (order: OrderAggregate, part: NonNullable<OrderEditParts["customer"]>) =>
  part.target?.kind !== "new"
  && (part.target?.customerId ?? order.customerId ?? null) === (order.customerId ?? null)
  && (order.buyer?.name ?? null) === (part.value?.name ?? null) && (order.buyer?.phone ?? null) === (part.value?.phone ?? null)
  && (part.billing === undefined || sameBilling(order.billing, part.billing));

function isDeliveryApplied(order: OrderAggregate, { change, dispatch }: NonNullable<OrderEditParts["delivery"]>): boolean {
  if (dispatch?.kind === "stated" && dispatch.day !== order.scheduledDispatchDate) return false;
  return change === undefined || isChangeApplied(order, change);
}

function isChangeApplied(order: OrderAggregate, change: DeliveryEdit): boolean {
  const stored = order.delivery;
  if (!stored) return false;
  if (change.kind === "amend") {
    const amendment = change.amendment;
    if (stored.method !== amendment.method || !sameRecipient(stored.recipient, amendment.recipient)) return false;
    return amendment.method !== "home" || (stored.method === "home" && stored.destination.address === amendment.address && stored.destination.instructions === amendment.instructions);
  }
  const { selection, expectedPrice } = change;
  if (stored.method !== selection.method || stored.recordedBy.kind !== "seller" || !sameRecipient(stored.recipient, selection.recipient) ||
    !sameOptionalMoney(order.deliveryCost, expectedPrice)) return false;
  if (selection.method === "store") return true;
  if (stored.method === "home" && selection.method === "home")
    return stored.pricing.rateId === selection.rateId && stored.destination.districtCode === selection.destination.districtCode &&
      stored.destination.address === selection.destination.address && stored.destination.instructions === (selection.destination.instructions || null);
  return stored.method === "agency" && selection.method === "agency" && stored.pricing.rateId === selection.rateId &&
    stored.destination.districtCode === selection.districtCode && stored.agency.id === selection.agencyId;
}

/** True when the stored state of `part` already equals the requested one, so the part is dropped before any lock or revision check. */
function isApplied(order: OrderAggregate, input: OrderEditParts, part: OrderPart): boolean {
  if (part === "items") return input.items !== undefined && isItemsApplied(order, input.items);
  if (part === "customer") return input.customer !== undefined && isCustomerApplied(order, input.customer);
  return input.delivery !== undefined && isDeliveryApplied(order, input.delivery);
}

/** A cancelled order refuses every edit and a delivery that left pending refuses items and delivery. A live sale document does not: changing the order is the business's decision. Deducted stock does not lock items: the stock listener settles the difference. */
function checkLocks(order: OrderAggregate, parts: ReadonlySet<OrderPart>): Result<null, OrderDomainError> {
  if (parts.size === 0) return ok(null);
  if (order.cancelled) return failure("ORDER_CANCELLED", "Order is cancelled");
  const touchesFulfillment = parts.has("items") || parts.has("delivery");
  if (touchesFulfillment && order.deliveryStatus !== "pending") return failure("DELIVERY_LOCKED", "Delivery has progressed");
  return ok(null);
}

/** The customer of an order the buyer confirmed can be changed but not cleared: the buyer's own name and phone are part of what they confirmed. */
function checkCustomerRequired(order: OrderAggregate, input: OrderEditParts): Result<null, CustomerRequired> {
  if (input.customer?.value === null && order.checkoutConfirmedAt !== null)
    return err({ code: "CUSTOMER_REQUIRED", message: "The customer of an order confirmed by the buyer cannot be cleared" });
  return ok(null);
}

function planItems(order: OrderAggregate, lines: readonly OrderLineRequest[]): Result<ItemsPlan, OrderDomainError> {
  if (lines.length === 0) return failure("INVALID_ORDER", "An order needs at least one item");
  if (lines.length > maxOrderLines) return failure("INVALID_ORDER", `An order has at most ${maxOrderLines} lines`);
  const seen = new Set<string>();
  for (const line of lines) {
    if (!parseOrderLineQuantity(line.quantity).success) return failure("INVALID_ORDER", `Quantity must be a whole number from 1 to ${maxOrderLineQuantity}`);
    if (seen.has(line.variantId)) return failure("INVALID_ORDER", "A variant appears only once in the order");
    seen.add(line.variantId);
  }
  const stored = new Map(order.items.map((item) => [item.variantId, item.quantity as number]));
  const lookup = lines.filter((line) => line.quantity > (stored.get(line.variantId) ?? 0)).map((line) => line.variantId);
  const repriced = lines.filter((line) => stored.has(line.variantId) && (line.quantity as number) < stored.get(line.variantId)!).map((line) => line.variantId);
  return ok({ lookup, repriced });
}

const sellablePricing = (variant: SellableVariant): VariantPricing => ({ salePrice: variant.unitPrice, volumePrices: variant.volumePrices });

/**
 * Applies the final lines. A kept line keeps its item row (id, copied data, mentioned price) and takes the new quantity; its regular price follows the single line rule
 * of `resolveLineUnitPrice`: unchanged with the same quantity, resolved against the current tiers when the quantity changes. A new line takes the price its quantity reaches.
 * Only new and raised lines need their variant to be sellable; `pricing` carries the current pricing of the lowered lines (absent = not read).
 * A kept line keeps its promotion. A new variant of a product the order already had takes the best promotion stored on that product's lines,
 * a new product the best active one, and neither gets a manual discount nobody asked for. Then the order discount applies over the lines.
 * `repricedLines` counts the lines stored at a tier price: a regular price different from the sale price of a variant that has tiers.
 */
function applyItems(order: OrderAggregate, lines: readonly OrderLineRequest[], variants: readonly SellableVariant[], pricing: ReadonlyMap<VariantId, VariantPricing>,
  newItemId: () => OrderItemId, discounts: EditDiscounts = noDiscounts): Result<Readonly<{ order: OrderAggregate; changes: OrderItemChanges; repricedLines: number }>, BuildOrderError | VariantNotFound | OrderDiscountError> {
  const sellable = new Map(variants.map((variant) => [variant.variantId, variant]));
  const stored = new Map(order.items.map((item) => [item.variantId, item]));
  const next: OrderItem[] = [];
  let repricedLines = 0;
  const countTier = (unitPrice: Money, current: VariantPricing | null) => {
    if (current && current.volumePrices.length > 0 && unitPrice.amount !== current.salePrice.amount) repricedLines += 1;
  };
  /** The promotions of a line that enters: those the order froze for its product, or the active ones of a product it did not have. */
  const promotionsOf = (variantId: VariantId): readonly Promotion[] => {
    const productId = discounts.productIds.get(variantId);
    if (!productId) return [];
    const ofProduct = order.items.filter((item) => discounts.productIds.get(item.variantId) === productId);
    return ofProduct.length > 0 ? ofProduct.flatMap((item) => item.discounts?.promotion ?? []) : discounts.promotions.get(productId) ?? [];
  };
  const priced = (item: OrderItem, regular: Money, promotions: readonly Promotion[], line: OrderLineRequest) => {
    const result = discountLine(item, { regular, promotions, request: line.discount, author: discounts.author });
    if (result.success) next.push(result.data);
    return result;
  };
  for (const line of lines) {
    const kept = stored.get(line.variantId);
    const quantity = line.quantity as number as PositiveInteger;
    const same = kept !== undefined && (line.quantity as number) === (kept.quantity as number);
    if (kept && same && line.discount === undefined) {
      next.push(kept);
      continue;
    }
    let item: OrderItem;
    let regular: Money;
    if (kept && same) {
      item = kept;
      regular = regularUnitPriceOf(kept);
    } else {
      const variant = sellable.get(line.variantId);
      const lowered = kept !== undefined && (line.quantity as number) < (kept.quantity as number);
      if (!lowered && !variant) return err({ code: "VARIANT_NOT_FOUND", message: "The variant is no longer available", variantId: line.variantId });
      const current = lowered ? pricing.get(line.variantId) ?? null : sellablePricing(variant!);
      regular = kept ? resolveLineUnitPrice({ kind: "kept", unitPrice: regularUnitPriceOf(kept), quantity: kept.quantity, pricing: current }, line.quantity)
        : resolveLineUnitPrice({ kind: "new", pricing: current! }, line.quantity);
      countTier(regular, current);
      item = kept ? { ...kept, quantity } : { id: newItemId(), variantId: variant!.variantId, productName: variant!.productName, variantAttributes: variant!.variantAttributes,
        sku: variant!.sku, quantity, unitPrice: regular, subtotal: regular, mentionedPrice: null, stockDeductedQuantity: 0 };
    }
    const promotion = kept?.discounts?.promotion;
    const applied = priced(item, regular, kept ? (promotion ? [promotion] : []) : promotionsOf(line.variantId), line);
    if (!applied.success) return applied;
  }
  const asked = withRequestedOrderDiscount({ ...order, items: next as unknown as OrderAggregate["items"] }, discounts.orderDiscount, discounts.author);
  if (!asked.success) return asked;
  // `appendItems` with no variants rebuilds the items and totals of the order it receives, keeping the delivery charge and each line's unit price.
  const rebuilt = orderStateMachine.appendItems(asked.data, [], newItemId);
  if (!rebuilt.success) return rebuilt;
  const charged = checkProductsCharged(rebuilt.data);
  if (!charged.success) return charged;
  const requested = new Set(lines.map((line) => line.variantId));
  const previous = new Map(order.items.map((item) => [item.id, item]));
  return ok({ order: rebuilt.data, repricedLines, changes: {
    added: rebuilt.data.items.filter((item) => !previous.has(item.id)),
    updated: rebuilt.data.items.filter((item) => previous.has(item.id) && previous.get(item.id)?.quantity !== item.quantity),
    removedItemIds: order.items.filter((item) => !requested.has(item.variantId)).map((item) => item.id),
  } });
}

/** Empty customer: a contact keeps its link with empty details, anything else loses its buyer row. */
function applyCustomer(order: OrderAggregate, value: BuyerData | null, billing?: OrderBilling | null): OrderAggregate {
  const contactId = order.buyer?.contactId ?? null;
  const withBilling = billing === undefined ? order : { ...order, billing };
  if (value) return { ...withBilling, buyer: { contactId, name: value.name, phone: value.phone } };
  return { ...withBilling, buyer: contactId ? { contactId, name: null, phone: null } : null };
}

/** Changes the recipient (and the address and reference of a home delivery) without a new quote: pricing, cost, charge and total stay. */
function amendDelivery(order: OrderAggregate, amendment: DeliveryAmendment, author: DeliveryAuthor): Result<OrderAggregate, OrderDomainError> {
  const stored = order.delivery;
  if (!stored || stored.method !== amendment.method) return failure("INVALID_ORDER", "The delivery method cannot change without a new quote");
  const changed = stored.method === "home" && amendment.method === "home"
    ? { ...stored, recipient: amendment.recipient, destination: { ...stored.destination, address: amendment.address, instructions: amendment.instructions }, recordedBy: author }
    : { ...stored, recipient: amendment.recipient, recordedBy: author };
  const parsed = parseDeliverySnapshot(changed);
  return parsed.success ? ok({ ...order, delivery: parsed.data }) : parsed;
}

export const orderEdit = { isApplied, checkLocks, checkCustomerRequired, planItems, applyItems, applyCustomer, amendDelivery } as const;
