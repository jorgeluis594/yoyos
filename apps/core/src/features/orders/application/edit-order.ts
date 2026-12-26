import type { OrderBilling } from "@shared/orders-billing";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { err, ok } from "@shared/functional";
import type { Currency, Money } from "@shared/money";
import type { AppError, Result } from "@shared/result";
import type { PeruDistrictError } from "@shared/peru-geography";
import type { ResolveRateError } from "@core/src/features/delivery-settings";
import type { TransactionEndingError } from "@core/src/shared/application/contained-failure";
import type { BuyerData, OrderBuyer } from "@core/src/features/orders/domain/checkout";
import type { SellableVariant } from "@core/src/features/orders/domain/catalog-order";
import type { CompanyId, ContactId, OrderId, OrderItemId } from "@core/src/features/orders/domain/order";
import { orderEdit, type CustomerRequired, type DeliveryEdit, type EditCustomerTarget, type OrderItemChanges, type OrderLineQuantity, type OrderLineRequest, type OrderPart, type VariantNotFound } from "@core/src/features/orders/domain/order-edit";
import type { Customer, CustomerDelivery, CustomerId, FavoritePaymentMethodId } from "@core/src/features/customers/domain/customer";
import { isEmptyContactCustomer, typedIdentityOf } from "@core/src/features/orders/domain/order-customer";
import type { ResolutionOutcome } from "@core/src/features/customers/domain/resolution";
import type { IdentityField, PhoneConflict } from "@core/src/features/customers/domain/customer-updates";
import type { CorrectCustomerInput, CustomerNotFound } from "@core/src/features/customers/application/correct-customer";
import type { SettleInput, SettleTypedResult } from "@core/src/features/customers/application/settle-customer";
import { orderRevisions, type OrderRevision } from "@core/src/features/orders/domain/order-revisions";
import { orderStateMachine, type OrderAggregate, type OrderDomainError, type RatedDeliverySelection, type ResolvedDelivery, type DispatchScheduleChange } from "@core/src/features/orders/domain/order-state-machine";
import type { OfferedDispatch } from "@shared/dispatch-days";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings";
import { dispatchAfterReplacement, unstatedDispatch, type DispatchRequest } from "@core/src/features/orders/domain/delivery-dispatch";
import { movedDay, type DeliveryWrite } from "@core/src/features/orders/application/set-delivery";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { VariantPricing } from "@shared/volume-prices";
import type { OrderAccess, SellingAccess } from "@core/src/features/orders/application/create-order";
import type { DiscountRequest, OrderDiscountError, UserId } from "@core/src/features/orders/domain/order";
import { checkDiscountCap, freeDeliveryLossOf, hasManualDiscounts } from "@core/src/features/orders/domain/order-discounts";
import { deliveryPaymentOf, settleFreeDelivery } from "@core/src/features/orders/domain/order-state-machine";
import type { FreeDeliveryTerms, Promotion } from "@shared/discounts";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import type { OrderEdited } from "@core/src/features/orders/application/events";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { describeOrderStockDue, type StockEventResult, type StockReader } from "@core/src/features/orders/application/describe-order-stock-due";
import { planItemsEdit, settleEditStock, writeItemsEdit, type EditVerdicts, type ItemsEditRecords, type PlannedItemsEdit } from "@core/src/features/orders/application/apply-items-edit";

/** The id the client gives one addition from the order detail: a repeat of it adds nothing. */
export type AdditionId = string & { readonly __brand: "AdditionId" };
/** One product added from the order detail. It is turned into final lines under the order lock, so it carries no revision. */
export type ItemAddition = Readonly<{ additionId: AdditionId; variantId: VariantId; quantity: OrderLineQuantity }>;
type FinalItems = Readonly<{ base: OrderRevision; lines: readonly [OrderLineRequest, ...OrderLineRequest[]]; orderDiscount?: DiscountRequest }>;

export type EditOrderInput = Readonly<{
  orderId: OrderId;
  items?: FinalItems | Readonly<{ add: ItemAddition }>;
  /** `refuse` saves nothing when the edit loses the free delivery; absent or `accept` charges it. */
  freeDeliveryLoss?: "refuse" | "accept";
  /** `billing` absent leaves the stored billing data as it is; `favoritePaymentMethodId` absent leaves the customer's «Pago favorito» as it is, `null` removes it. */
  customer?: Readonly<{ base: OrderRevision; value: BuyerData | null; billing?: OrderBilling | null; target?: EditCustomerTarget; favoritePaymentMethodId?: FavoritePaymentMethodId | null }>;
  /** Without `change` only the dispatch day moves. */
  delivery?: Readonly<{ base: OrderRevision; change?: DeliveryEdit; dispatch?: DispatchRequest }>;
}>;
export type EditOrderAccess = SellingAccess;

export type EditOrderError =
  | OrderDomainError | ResolveRateError | PeruDistrictError
  | Readonly<{ code: "INVALID_INPUT" | "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "DELIVERY_UNAVAILABLE" | "DELIVERY_METHOD_DISABLED"; message: string }>
  | CustomerRequired | CustomerNotFound | PhoneConflict | FavoritePaymentMethodNotFound
  | Readonly<{ code: "ORDER_CHANGED"; message: string; parts: readonly [OrderPart, ...OrderPart[]] }>
  | VariantNotFound
  | OrderDiscountError
  | TransactionEndingError;

/** What the order's customer link did in one edit, so the composition logs it once the outcome is known. */
export type CustomerEditEvent =
  | Readonly<{ kind: "assigned"; fromCustomerId: CustomerId | null; toCustomerId: CustomerId; target: EditCustomerTarget["kind"] }>
  | Readonly<{ kind: "resolved"; customerId: CustomerId; outcome: ResolutionOutcome }>
  | Readonly<{ kind: "identity_updated"; customerId: CustomerId; written: readonly IdentityField[] }>
  | Readonly<{ kind: "contact_moved"; contactId: ContactId; fromCustomerId: CustomerId; toCustomerId: CustomerId; moved: boolean }>
  | Readonly<{ kind: "favorite_payment_method_set"; customerId: CustomerId; cleared: boolean }>;

export type OrderDetailsToRemember = Readonly<{ customerId: CustomerId; homeDelivery?: CustomerDelivery; billing?: OrderBilling }>;

export type EditOrderDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, EditOrderError>>) => Promise<Result<T, EditOrderError>>;
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, EditOrderError>>;
  /** Products capability: active variants only, one batched lookup. */
  findSellableVariants: (ids: readonly VariantId[]) => Promise<Result<readonly SellableVariant[], EditOrderError>>;
  /** Products capability: sellable and not hidden. Only an addition reads it: a hidden product cannot be added from the order detail. */
  findOfferedVariants: (ids: readonly VariantId[]) => Promise<Result<readonly SellableVariant[], EditOrderError>>;
  /** Whether a line of the locked order already carries this addition. */
  findAddition: (orderId: OrderId, companyId: CompanyId, additionId: AdditionId) => Promise<Result<boolean, EditOrderError>>;
  /** Writes the addition on the line it created or raised. */
  saveAddition: (orderId: OrderId, companyId: CompanyId, itemId: OrderItemId, additionId: AdditionId) => Promise<Result<null, EditOrderError>>;
  /** Products capability: sale price and tiers of any variant, read only for kept lines whose quantity is lowered. */
  findVariantPricing: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, VariantPricing>, EditOrderError>>;
  resolveRatedDelivery: (selection: RatedDeliverySelection, access: OrderAccess, currency: Currency, expectedPrice: Money | null) => Promise<Result<ResolvedDelivery, EditOrderError>>;
  saveItemChanges: (order: OrderAggregate, changes: OrderItemChanges) => Promise<Result<null, EditOrderError>>;
  saveOrderCustomer: (id: OrderId, companyId: CompanyId, buyer: OrderBuyer | null) => Promise<Result<null, EditOrderError>>;
  /** The buyer's contact, read without a lock: it is locked before the order, as chat message handling does. */
  findOrderContact: (id: OrderId, companyId: CompanyId) => Promise<Result<ContactId | null, EditOrderError>>;
  lockContact: (contactId: ContactId) => Promise<Result<null, EditOrderError>>;
  ensureCustomerForContact: (contactId: ContactId) => Promise<Result<Readonly<{ customerId: CustomerId }>, EditOrderError>>;
  /** Customers capabilities, joined to this transaction. */
  findCustomerForOrder: (input: Readonly<{ customerId: CustomerId }>) => Promise<Result<Customer | null, EditOrderError>>;
  settleTypedCustomer: (input: SettleInput) => Promise<Result<SettleTypedResult, EditOrderError>>;
  correctCustomer: (input: CorrectCustomerInput) => Promise<Result<Readonly<{ customer: Customer; written: readonly IdentityField[] }>, EditOrderError>>;
  setOrderCustomer: (id: OrderId, companyId: CompanyId, customerId: CustomerId | null) => Promise<Result<null, EditOrderError>>;
  moveContactToCustomer: (input: Readonly<{ contactId: ContactId; from: CustomerId; to: CustomerId }>) => Promise<Result<Readonly<{ moved: boolean }>, EditOrderError>>;
  rememberOrderDetails: (details: OrderDetailsToRemember) => Promise<Result<null, EditOrderError>>;
  /** Customers capability: writes the «Pago favorito» only when it differs; a method that is not a current one of the company is refused. */
  setFavoritePaymentMethod: (input: Readonly<{ customerId: CustomerId; paymentMethodId: FavoritePaymentMethodId | null }>) => Promise<Result<Readonly<{ changed: boolean }>, EditOrderError>>;
  saveOrderBilling: (id: OrderId, companyId: CompanyId, billing: OrderBilling | null) => Promise<Result<null, EditOrderError>>;
  saveDelivery: (id: OrderId, companyId: CompanyId, change: DeliveryWrite) => Promise<Result<null, EditOrderError>>;
  /** The write of the day alone, which also serves an order without delivery. */
  saveDispatchSchedule: (id: OrderId, companyId: CompanyId, change: DispatchScheduleChange) => Promise<Result<null, EditOrderError>>;
  /** Delivery settings capability: the days an option offers now, read only when a day is added to a delivery without transit time. */
  readOptionDispatch: (companyId: CompanyId, optionId: DeliveryOptionId) => Promise<Result<OfferedDispatch | null, EditOrderError>>;
  /** In-transaction event: the orders listener deducts the stock when the edit made the order due and it fits, or settles the difference of an order that is already deducted. */
  publishStockEvent: (payload: OrderEdited) => Promise<Result<DeductionOutcome, TransactionEndingError>>;
  /** In-transaction event after units went back to the stock: waiting orders that now fit are served. Contained failures come back inside the outcome and are ignored. */
  publishStockIncreased: (warehouseId: WarehouseId, variantIds: readonly [VariantId, ...VariantId[]]) => Promise<Result<unknown, TransactionEndingError>>;
  findVariantStock: StockReader;
  newItemId: () => OrderItemId;
  /** Products capability and the discounts capabilities, joined to this transaction. */
  findProductIdsOfVariants: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, EditOrderError>>;
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, ActiveDiscountsError>>;
  activeFreeDeliveries: () => Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>>;
  sellerDiscountCap: () => Promise<Result<number | null, ActiveDiscountsError>>;
  reportDiscountRefused: (event: Readonly<{ companyId: CompanyId; userId: UserId; orderId: OrderId; error: OrderDiscountError }>) => void;
  reportFreeDeliveryLossRefused: (event: Readonly<{ companyId: CompanyId; orderId: OrderId; reason: "minimum" | "option" | "at_destination" }>) => void;
  /**
   * The seller-action records of the items step, wired by the composition. They are optional so that edits of a caller without change records
   * (unit fakes of the other parts) need not provide them: without them the items step gives no verdict and records no `sellerActedAt`.
   */
  setVerdictsForEdit?: (orderId: OrderId, companyId: CompanyId, verdicts: EditVerdicts, at: Date) => Promise<Result<null, EditOrderError>>;
  saveSellerActedAt?: (orderId: OrderId, companyId: CompanyId, at: Date) => Promise<Result<null, EditOrderError>>;
  markCorrectedCases?: ItemsEditRecords<EditOrderError>["markCorrectedCases"];
  clock?: () => Date;
}>;

export type EditedOrder = StockEventResult & Readonly<{ applied: readonly OrderPart[]; repricedLines: number; customerEvents: readonly CustomerEditEvent[] }>;

type CustomerLink = Readonly<{ customerId: CustomerId | null; changed: boolean; events: readonly CustomerEditEvent[] }>;
const unchangedLink = (order: OrderAggregate): CustomerLink => ({ customerId: order.customerId ?? null, changed: false, events: [] });

const homeDeliveryOf = (order: OrderAggregate): CustomerDelivery | undefined =>
  order.delivery?.method === "home" ? { districtCode: order.delivery.destination.districtCode, address: order.delivery.destination.address } : undefined;

/**
 * Decides the order's customer link for the sent customer part and writes the customer side of it (section 5 of the design). It runs after every validation,
 * so a failure exits before the identity lock. The buyer copy and the billing are saved by the caller.
 */
async function applyCustomerLink(order: OrderAggregate, part: NonNullable<EditOrderInput["customer"]>, deps: EditOrderDependencies): Promise<Result<CustomerLink, EditOrderError>> {
  const current = order.customerId ?? null;
  const contactId = order.buyer?.contactId ?? null;
  const events: CustomerEditEvent[] = [];
  const link = async (customerId: CustomerId | null): Promise<Result<CustomerLink, EditOrderError>> => {
    if (customerId === current) return ok({ customerId, changed: false, events });
    const saved = await deps.setOrderCustomer(order.id, order.companyId, customerId);
    return saved.success ? ok({ customerId, changed: customerId !== null, events }) : saved;
  };

  if (part.value === null) {
    // Emptying: a chat order goes back to its contact's customer, anything else loses the link.
    if (!contactId) return link(null);
    const ensured = await deps.ensureCustomerForContact(contactId);
    return ensured.success ? link(ensured.data.customerId) : ensured;
  }
  const { value, target } = part;
  const identity = typedIdentityOf(value);

  // The empty contact customer counts as no customer: it can be filled, and the contact leaves it when the order gets another one.
  let emptyContactCustomer: CustomerId | null = null;
  if (current && contactId) {
    const loaded = await deps.findCustomerForOrder({ customerId: current });
    if (!loaded.success) return loaded;
    if (!loaded.data) return err({ code: "CUSTOMER_NOT_FOUND", message: "Customer not found" });
    if (contactId && isEmptyContactCustomer(loaded.data)) emptyContactCustomer = current;
  }

  let destination: CustomerId;
  if (target?.kind === "existing") {
    const picked = await deps.findCustomerForOrder({ customerId: target.customerId });
    if (!picked.success) return picked;
    if (!picked.data) return err({ code: "CUSTOMER_NOT_FOUND", message: "Customer not found" });
    destination = picked.data.id;
  } else if (target?.kind === "new" || !current || emptyContactCustomer) {
    const settled = await deps.settleTypedCustomer({ current: emptyContactCustomer, document: target?.kind === "new" ? target.document : null, phone: identity.phone, name: identity.name });
    if (!settled.success) return settled;
    destination = settled.data.customer.id;
    events.push({ kind: "resolved", customerId: destination, outcome: settled.data.outcome });
  } else {
    // Correction of the current customer: only what differs from the buyer copy loaded under the order lock.
    destination = current;
    const nameChanged = value.name !== (order.buyer?.name ?? null);
    const phoneChanged = value.phone !== (order.buyer?.phone ?? null);
    if (nameChanged || phoneChanged) {
      const corrected = await deps.correctCustomer({ customerId: current, ...nameChanged ? { name: identity.name } : {}, ...phoneChanged ? { phone: identity.phone } : {} });
      if (!corrected.success) return corrected;
      if (corrected.data.written.length > 0) events.push({ kind: "identity_updated", customerId: current, written: corrected.data.written });
    }
  }
  if (target) events.push({ kind: "assigned", fromCustomerId: current, toCustomerId: destination, target: target.kind });

  const linked = await link(destination);
  if (!linked.success) return linked;
  if (contactId && emptyContactCustomer && destination !== emptyContactCustomer) {
    const moved = await deps.moveContactToCustomer({ contactId, from: emptyContactCustomer, to: destination });
    if (!moved.success) return moved;
    events.push({ kind: "contact_moved", contactId, fromCustomerId: emptyContactCustomer, toCustomerId: destination, moved: moved.data.moved });
  }
  return ok({ ...linked.data, events });
}

export type FavoritePaymentMethodNotFound = Readonly<{ code: "PAYMENT_METHOD_NOT_FOUND"; message: string }>;

/**
 * The «Pago favorito» the seller chose in Editar cliente, written on the customer the order belongs to after the save. It is not part of the order:
 * no revision guards it and an order without a customer (or a removed one) ignores it. A repeat writes nothing.
 */
async function applyFavorite(customerId: CustomerId | null, part: EditOrderInput["customer"], deps: EditOrderDependencies): Promise<Result<CustomerEditEvent | null, EditOrderError>> {
  if (part?.favoritePaymentMethodId === undefined || part.value === null || customerId === null) return ok(null);
  const paymentMethodId = part.favoritePaymentMethodId;
  const set = await deps.setFavoritePaymentMethod({ customerId, paymentMethodId });
  if (!set.success) return set;
  return ok(set.data.changed ? { kind: "favorite_payment_method_set", customerId, cleared: paymentMethodId === null } : null);
}

/** Records on the customer what the order now has: everything when the order got a different customer, otherwise only the part this save wrote. */
async function rememberDetails(order: OrderAggregate, next: OrderAggregate, link: CustomerLink, wrote: Readonly<{ billing: boolean; delivery: boolean }>, deps: EditOrderDependencies) {
  if (!link.customerId) return ok(null);
  const homeDelivery = link.changed || wrote.delivery ? homeDeliveryOf(next) : undefined;
  const billing = (link.changed || wrote.billing) && next.billing ? next.billing : undefined;
  if (!homeDelivery && !billing) return ok(null);
  return deps.rememberOrderDetails({ customerId: link.customerId, ...homeDelivery ? { homeDelivery } : {}, ...billing ? { billing } : {} });
}

/** The refusals of a discount are logged before they are answered; any other failure passes as it is. */
function refusedDiscount<E extends AppError>(order: OrderAggregate, access: EditOrderAccess, error: E, deps: Pick<EditOrderDependencies, "reportDiscountRefused">) {
  if (isDiscountRefusal(error)) deps.reportDiscountRefused({ companyId: order.companyId, userId: access.userId, orderId: order.id, error });
  return err(error);
}

const isDiscountRefusal = (error: AppError): error is OrderDiscountError =>
  error.code === "INVALID_DISCOUNT" || error.code === "DISCOUNTS_COVER_PRODUCTS" || error.code === "SELLER_DISCOUNT_LIMIT";

/** The cap is read only for a capped person on an order that would carry a manual discount. */
export async function checkEditCap(before: OrderAggregate, after: OrderAggregate, access: EditOrderAccess, deps: Pick<EditOrderDependencies, "sellerDiscountCap">) {
  if (access.discountAuthority === "unlimited" || !hasManualDiscounts(after)) return ok(null);
  const cap = await deps.sellerDiscountCap();
  return cap.success ? checkDiscountCap({ before, after, authority: access.discountAuthority, percent: cap.data }) : cap;
}

/** Gives, keeps or takes the free delivery of an edited order; losing it is refused when the client asked to be told first. */
export async function settleEditFreeDelivery(before: OrderAggregate, after: OrderAggregate, loss: "refuse" | "accept" | undefined,
  deps: Pick<EditOrderDependencies, "activeFreeDeliveries" | "reportFreeDeliveryLossRefused">):
  Promise<Result<OrderAggregate, ActiveDiscountsError | OrderDomainError | Extract<OrderDiscountError, { code: "FREE_DELIVERY_LOST" }>>> {
  // Offers are read only where one could be given: a prepaid delivery with a cost.
  const coverable = deliveryPaymentOf(after.delivery) === "prepaid" && (after.deliveryCost?.amount ?? 0) > 0;
  const offers = coverable ? await deps.activeFreeDeliveries() : ok<readonly FreeDeliveryTerms[]>([]);
  if (!offers.success) return offers;
  const settled = settleFreeDelivery(after, offers.data);
  if (!settled.success) return settled;
  const lost = loss === "refuse" ? freeDeliveryLossOf(before, settled.data) : null;
  if (!lost) return settled;
  deps.reportFreeDeliveryLossRefused({ companyId: before.companyId, orderId: before.id, reason: lost.reason });
  return err(lost);
}

/** The parts that differ from the stored state, in the fixed order items, customer, delivery. */
function pendingParts(order: OrderAggregate, input: ResolvedEditInput): OrderPart[] {
  return (["items", "customer", "delivery"] as const).filter((part) => input[part] !== undefined && !orderEdit.isApplied(order, input, part));
}

type ResolvedEditInput = Omit<EditOrderInput, "items"> & Readonly<{ items?: FinalItems }>;
type ResolvedAddition = Readonly<{ kind: "repeated" }> | Readonly<{ kind: "lines"; items: FinalItems }>;

/**
 * The final lines an addition asks for: the stored ones plus the new or increased one. A repeat of the addition is answered before anything else is
 * looked at, so it succeeds also on an order that was locked meanwhile.
 */
async function resolveAddition(order: OrderAggregate, add: ItemAddition, deps: EditOrderDependencies): Promise<Result<ResolvedAddition, EditOrderError>> {
  const applied = await deps.findAddition(order.id, order.companyId, add.additionId);
  if (!applied.success) return applied;
  if (applied.data) return ok({ kind: "repeated" });
  const locked = orderEdit.checkLocks(order, new Set<OrderPart>(["items"]));
  if (!locked.success) return locked;
  const offered = await deps.findOfferedVariants([add.variantId]);
  if (!offered.success) return offered;
  if (!offered.data.some((variant) => variant.variantId === add.variantId)) return err({ code: "VARIANT_NOT_FOUND", message: "Variant is not available", variantId: add.variantId });
  const stored: OrderLineRequest[] = order.items.map((item) => ({ variantId: item.variantId, quantity: item.quantity as number as OrderLineQuantity }));
  const lines = stored.some((line) => line.variantId === add.variantId)
    ? stored.map((line) => line.variantId === add.variantId ? { ...line, quantity: Math.min(line.quantity + add.quantity, maxOrderLineQuantity) as OrderLineQuantity } : line)
    : [...stored, { variantId: add.variantId, quantity: add.quantity }];
  const [first, ...rest] = lines;
  return first ? ok({ kind: "lines", items: { base: orderRevisions(order).items, lines: [first, ...rest] } }) : err({ code: "INVALID_INPUT", message: "The order has no lines" });
}

/** The answer of a request that writes nothing on the order. */
async function unchanged(order: OrderAggregate, deps: EditOrderDependencies): Promise<Result<EditedOrder, EditOrderError>> {
  const described = await describeOrderStockDue([order], { readStock: deps.findVariantStock, inSnapshot: (read) => read() });
  return described.success ? ok({ order, stockDue: described.data.get(order.id) ?? null, outcome: null, applied: [], repricedLines: 0, customerEvents: [] }) : described;
}

const itemsRecords = (deps: EditOrderDependencies): ItemsEditRecords<EditOrderError> => ({
  saveItemChanges: deps.saveItemChanges,
  setVerdictsForEdit: deps.setVerdictsForEdit ?? (async () => ok(null)),
  saveSellerActedAt: deps.saveSellerActedAt ?? (async () => ok(null)),
  ...deps.markCorrectedCases && { markCorrectedCases: deps.markCorrectedCases },
  clock: deps.clock ?? (() => new Date()),
});

/**
 * Applies the final state of the sent parts under the order lock. A part already equal to the stored state is dropped (idempotent repeat),
 * the others are refused by the state locks, then by their revision, and then written. It never touches payments, never moves stock itself and never refuses for stock:
 * when items or delivery changed it publishes `order_edited`; the orders listener deducts the stock if the order became due, or settles the difference
 * (with the deducted units of the deleted lines in the payload) when the stock was already deducted.
 */
export async function editOrder(input: EditOrderInput, access: EditOrderAccess, deps: EditOrderDependencies): Promise<Result<EditedOrder, EditOrderError>> {
  if (!input.items && !input.customer && !input.delivery) return err({ code: "INVALID_INPUT", message: "An edit needs at least one part" });
  if (input.delivery && !input.delivery.change && input.delivery.dispatch?.kind !== "stated")
    return err({ code: "INVALID_INPUT", message: "A delivery part needs a change or a day" });
  if (input.customer?.value === null && input.customer.target) return err({ code: "INVALID_INPUT", message: "A customer target needs a customer" });
  return deps.transaction(access.companyId, async () => {
    // Contact before order, as chat message handling locks them. Only an edit of the customer takes the contact lock, so item and delivery edits never queue behind chat messages.
    if (input.customer) {
      const contact = await deps.findOrderContact(input.orderId, access.companyId);
      if (!contact.success) return contact;
      if (contact.data) {
        const locked = await deps.lockContact(contact.data);
        if (!locked.success) return locked;
      }
    }
    const found = await deps.findOrderForUpdate(input.orderId, access.companyId);
    if (!found.success) return found;
    const order = found.data;
    if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });

    const { items: requested, ...rest } = input;
    const addition = requested && "add" in requested ? requested.add : null;
    let items = requested && !("add" in requested) ? requested : undefined;
    if (addition) {
      const resolved = await resolveAddition(order, addition, deps);
      if (!resolved.success) return resolved;
      if (resolved.data.kind === "repeated") return unchanged(order, deps);
      items = resolved.data.items;
    }
    const edit: ResolvedEditInput = { ...rest, ...items ? { items } : {} };

    const parts = pendingParts(order, edit);
    if (parts.length === 0) {
      // Only the «Pago favorito» may differ: it goes on the order's customer and counts as a saved customer part.
      const favorite = await applyFavorite(order.customerId ?? null, input.customer, deps);
      if (!favorite.success) return favorite;
      const described = await describeOrderStockDue([order], { readStock: deps.findVariantStock, inSnapshot: (read) => read() });
      return described.success ? ok({ order, stockDue: described.data.get(order.id) ?? null, outcome: null, applied: favorite.data ? ["customer"] : [], repricedLines: 0,
        customerEvents: favorite.data ? [favorite.data] : [] }) : described;
    }
    const locked = orderEdit.checkLocks(order, new Set(parts));
    if (!locked.success) return locked;
    const required = parts.includes("customer") ? orderEdit.checkCustomerRequired(order, edit) : ok(null);
    if (!required.success) return required;

    const revisions = orderRevisions(order);
    const changedElsewhere = parts.filter((part) => edit[part]?.base !== revisions[part]);
    const [firstChanged, ...otherChanged] = changedElsewhere;
    if (firstChanged) return err({ code: "ORDER_CHANGED", message: "The order changed since it was loaded", parts: [firstChanged, ...otherChanged] });

    let next = order;
    let planned: PlannedItemsEdit | null = null;
    if (parts.includes("items") && edit.items) {
      const plan = await planItemsEdit(order, edit.items.lines, deps, { author: { userId: access.userId, name: access.userName }, orderDiscount: edit.items.orderDiscount });
      if (!plan.success) return refusedDiscount(order, access, plan.error, deps);
      const capped = await checkEditCap(order, plan.data.order, access, deps);
      if (!capped.success) return refusedDiscount(order, access, capped.error, deps);
      next = plan.data.order;
      planned = plan.data;
    }
    if (parts.includes("customer") && input.customer) next = orderEdit.applyCustomer(next, input.customer.value, input.customer.billing);
    // A day alone leaves the delivery as it is: it is saved with its transit time and nothing else of the delivery happens.
    const change = parts.includes("delivery") ? input.delivery?.change : undefined;
    const dayAlone = parts.includes("delivery") && !change;
    if (parts.includes("delivery") && input.delivery) {
      const dispatch = input.delivery.dispatch ?? unstatedDispatch;
      if (!change) {
        const allowed = orderStateMachine.canSetDelivery(next);
        if (!allowed.success) return allowed;
      }
      if (change?.kind === "replace") {
        const allowed = orderStateMachine.canSetDelivery(next);
        if (!allowed.success) return allowed;
        const resolved = await deps.resolveRatedDelivery(change.selection, access, next.total.currency, change.expectedPrice);
        if (!resolved.success) return resolved;
        const replaced = orderStateMachine.setDelivery(next, { resolved: resolved.data });
        if (!replaced.success) return replaced;
        next = { ...replaced.data, ...dispatchAfterReplacement(order, resolved.data.dispatch, dispatch) };
      } else {
        if (change) {
          const amended = orderEdit.amendDelivery(next, change.amendment, { kind: "seller", userId: access.userId });
          if (!amended.success) return amended;
          next = amended.data;
        }
        if (dispatch.kind === "stated") {
          const moved = await movedDay(order, dispatch.day, deps);
          if (!moved.success) return moved;
          next = { ...next, ...moved.data };
        }
      }
    }
    if (parts.includes("items") || change?.kind === "replace") {
      const settled = await settleEditFreeDelivery(order, next, input.freeDeliveryLoss, deps);
      if (!settled.success) return settled;
      next = settled.data;
    }
    const summary = orderStateMachine.getPaymentSummary(next);
    if (!summary.success) return summary;

    // The customer side goes first, so a refused correction leaves nothing written even before the transaction rolls back.
    let link = unchangedLink(order);
    if (parts.includes("customer") && input.customer) {
      const linked = await applyCustomerLink(order, input.customer, deps);
      if (!linked.success) return linked;
      link = linked.data;
      // The saved link goes into the aggregate the edit returns, so its revisions equal a fresh read of the stored order.
      next = { ...next, customerId: link.customerId };
    }
    if (planned) {
      // With a delivery part the items are written as planned, under the stored delivery, and the delivery step writes what both settled.
      const saved = await writeItemsEdit(order, change ? planned : { ...planned, order: next }, itemsRecords(deps));
      if (!saved.success) return saved;
      const line = addition && planned.order.items.find((item) => item.variantId === addition.variantId);
      if (addition && line) {
        const marked = await deps.saveAddition(order.id, order.companyId, line.id, addition.additionId);
        if (!marked.success) return marked;
      }
    }
    if (parts.includes("customer")) {
      const saved = await deps.saveOrderCustomer(order.id, order.companyId, next.buyer);
      if (!saved.success) return saved;
      if (input.customer?.billing !== undefined) {
        const billing = await deps.saveOrderBilling(order.id, order.companyId, next.billing);
        if (!billing.success) return billing;
      }
    }
    if (change) {
      const saved = await deps.saveDelivery(order.id, order.companyId, next);
      if (!saved.success) return saved;
    } else if (dayAlone) {
      const saved = await deps.saveDispatchSchedule(order.id, order.companyId, next);
      if (!saved.success) return saved;
    }
    const favorite = await applyFavorite(link.customerId, input.customer, deps);
    if (!favorite.success) return favorite;
    if (favorite.data) link = { ...link, events: [...link.events, favorite.data] };
    const remembered = await rememberDetails(order, next, link, { billing: input.customer?.billing !== undefined && parts.includes("customer"), delivery: change !== undefined }, deps);
    if (!remembered.success) return remembered;

    const settled = await settleEditStock(order, next, { items: parts.includes("items"), delivery: change !== undefined }, planned?.returns ?? [], access.userId, deps);
    if (!settled.success) return settled;
    const applied = favorite.data ? (["items", "customer", "delivery"] as const).filter((part) => part === "customer" || parts.includes(part)) : parts;
    return ok({ ...settled.data, applied, repricedLines: planned?.repricedLines ?? 0, customerEvents: link.events });
  });
}
