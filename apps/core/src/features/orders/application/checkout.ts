import { z } from "zod";
import type { DispatchDate } from "@shared/dispatch-date";
import { ok, err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import { orderStateMachine, type OrderAggregate, type RatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import { persistDeliveryChange, type SetDeliveryDependencies, type SetDeliveryError } from "@core/src/features/orders/application/set-delivery";
import { resolveShippingCost, type ResolveShippingDependencies } from "@core/src/features/orders/application/resolve-delivery-selection";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { checkoutState, checkoutView, checkExpectedTotal, maxCustomerNameLength, parseBuyer, parseCheckoutDocument, parseCheckoutInvoice,
  type BuyerData, type CheckoutAccess, type CheckoutBuyer, type CheckoutError, type CheckoutOrder, type CheckoutView, type ConfirmedBuyer, type CustomerWriteStep, type OrderNumber,
} from "@core/src/features/orders/domain/checkout";
import { buyerDispatch, type DispatchDayError } from "@core/src/features/orders/domain/delivery-dispatch";
import { decideCheckoutBilling } from "@core/src/features/orders/domain/checkout-billing";
import type { CheckoutInvoice } from "@core/src/features/orders/domain/order-customer";
import type { CustomerDocument, CustomerId, CustomerName, FavoritePaymentMethodId } from "@core/src/features/customers/domain/customer";
import type { SettleCheckoutResult, SettleInput } from "@core/src/features/customers/application/settle-customer";
import type { ResolutionOutcome } from "@core/src/features/customers/domain/resolution";
import type { IdentityField } from "@core/src/features/customers/domain/customer-updates";
import type { OrderBilling } from "@shared/orders-billing";
import type { ContactId } from "@core/src/features/orders/domain/order";

/** `buyer.document` and `invoice` are missing (read as null) in a page opened before the deploy. `favoritePaymentMethodId` becomes the customer's «Pago favorito» only when they have none. `invoiceNotAsked`: the page hid «Necesito factura», so the seller's factura stays. */
export type ConfirmOrderCheckoutInput = Readonly<{ buyer: CheckoutBuyer; invoice?: CheckoutInvoice | null; expectedTotal: Money; favoritePaymentMethodId?: FavoritePaymentMethodId; invoiceNotAsked?: boolean }>;
/** `recipient` names who receives the delivery that is kept; without it the kept delivery is untouched. */
export type CheckoutDeliveryChange = Readonly<{ kind: "keep"; recipient?: Readonly<{ name: string; phone: string }> }> | Readonly<{ kind: "replace"; selection: RatedDeliverySelection; expectedPrice: Money | null; dispatchDay: DispatchDate | null }>;
export type ConfirmCheckoutDeliveryInput = ConfirmOrderCheckoutInput & Readonly<{ delivery: CheckoutDeliveryChange }>;
export type ConfirmCheckoutDeliveryError = CheckoutError | SetDeliveryError | DispatchDayError;
export type ConfirmCheckoutDeliveryDependencies = Pick<CheckoutDependencies, "saveBuyer" | "saveConfirmed"> & CheckoutCustomerDependencies &
  Pick<SetDeliveryDependencies, "saveDelivery" | "publishStockEvent" | "findVariantStock" | "activeFreeDeliveries"> & ResolveShippingDependencies & Readonly<{
    transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, ConfirmCheckoutDeliveryError>>) => Promise<Result<T, ConfirmCheckoutDeliveryError>>;
    findOrderForUpdate: (access: CheckoutAccess) => Promise<Result<(CheckoutOrder & OrderAggregate) | null, ConfirmCheckoutDeliveryError>>;
  }>;
/** What the confirmation did to the customer, for the caller to log once the transaction has committed. */
export type CheckoutCustomerOutcome = Readonly<{
  customerId: CustomerId; outcome: ResolutionOutcome | "kept"; written: readonly IdentityField[]; phoneTaken: boolean;
  contactMove: Readonly<{ contactId: ContactId; from: CustomerId; to: CustomerId; moved: boolean }> | null;
}>;
export type CheckoutMutation = Readonly<{ checkout: CheckoutView; changed: boolean; fromCatalog: boolean; customer: CheckoutCustomerOutcome | null }>;
/** The customer capabilities of a confirmation. They run inside its transaction; the contact lock comes first, then the order lock, then the identity lock. */
export type CheckoutCustomerDependencies = Readonly<{
  findOrderContact: (access: CheckoutAccess) => Promise<Result<ContactId | null, CheckoutError>>;
  lockContact: (contactId: ContactId) => Promise<Result<null, CheckoutError>>;
  settleCheckoutCustomer: (input: SettleInput) => Promise<Result<SettleCheckoutResult, CheckoutError>>;
  setOrderCustomer: (access: CheckoutAccess, customerId: CustomerId) => Promise<Result<null, CheckoutError>>;
  moveContactToCustomer: (input: Readonly<{ contactId: ContactId; from: CustomerId; to: CustomerId }>) => Promise<Result<Readonly<{ moved: boolean }>, CheckoutError>>;
  saveOrderBilling: (access: CheckoutAccess, billing: OrderBilling | null) => Promise<Result<null, CheckoutError>>;
  rememberOrderDetails: (details: Readonly<{ customerId: CustomerId; homeDelivery?: Readonly<{ districtCode: string; address: string }>; billing?: OrderBilling }>) => Promise<Result<null, CheckoutError>>;
  /** Customers capability: a method that is not a current one of the company answers `applied: false` and the confirmation goes on. */
  setFavoritePaymentMethod: (input: Readonly<{ customerId: CustomerId; paymentMethodId: FavoritePaymentMethodId }>) => Promise<Result<Readonly<{ applied: boolean }>, CheckoutError>>;
}>;
export type CheckoutDependencies = CheckoutCustomerDependencies & Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CheckoutError>>) => Promise<Result<T, CheckoutError>>;
  findOrder: (access: CheckoutAccess) => Promise<Result<CheckoutOrder | null, CheckoutError>>;
  findOrderForUpdate: (access: CheckoutAccess) => Promise<Result<CheckoutOrder | null, CheckoutError>>;
  saveBuyer: (access: CheckoutAccess, buyer: ConfirmedBuyer) => Promise<Result<null, CheckoutError>>;
  saveConfirmed: (access: CheckoutAccess, at: Date) => Promise<Result<null, CheckoutError>>;
}>;

export type CheckoutPhotoError = Readonly<{ code: "PHOTOS_UNAVAILABLE"; message: string }>;
export type GetOrderCheckoutDependencies = Pick<CheckoutDependencies, "findOrder"> & Readonly<{
  /** Public URL of the current photo of each variant's product; variants without photo are absent. */
  findItemPhotos: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, string>, CheckoutPhotoError>>;
}>;
/** The view of the order paired with the current product photos, which are not part of the order. */
export type CheckoutPage = Readonly<{ checkout: CheckoutView; photos: ReadonlyMap<VariantId, string> }>;

const accessSchema = z.strictObject({ companyId: z.uuid(), orderId: z.uuid() });
const deliveryChangeSchema = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("keep"), recipient: z.strictObject({ name: z.string().trim().min(1), phone: z.string().trim().min(1) }).optional() }),
  z.strictObject({ kind: z.literal("replace"), selection: z.unknown(), expectedPrice: z.unknown(), dispatchDay: z.unknown() })]);
const unavailable = () => err({ code: "CHECKOUT_UNAVAILABLE" as const, message: "Checkout is unavailable" });
function matches(order: CheckoutOrder | null, access: CheckoutAccess): order is CheckoutOrder {
  return order !== null && order.id === access.orderId && order.companyId === access.companyId;
}

/** The seller's read of an order's checkout: a plain tenant-scoped read, never a write or a row lock that would hold back a buyer confirming. */
export async function enableOrderCheckout(orderId: OrderId, context: OrderAccess, deps: Pick<CheckoutDependencies, "findOrder">): Promise<Result<Readonly<{ number: OrderNumber }>, CheckoutError>> {
  const access = { companyId: context.companyId, orderId };
  if (!accessSchema.safeParse(access).success || !context.userId) return unavailable();
  const found = await deps.findOrder(access);
  if (!found.success) return found;
  if (!matches(found.data, access)) return unavailable();
  const order = found.data;
  const state = checkoutState(order);
  if (!state.success) return state;
  if (order.cancelled) return err({ code: "ORDER_CANCELLED", message: "Order is cancelled" });
  return order.checkoutEnabledAt ? ok({ number: order.number }) : unavailable();
}

export async function getOrderCheckout(access: CheckoutAccess, deps: GetOrderCheckoutDependencies): Promise<Result<CheckoutPage, CheckoutError>> {
  if (!accessSchema.safeParse(access).success) return unavailable();
  const found = await deps.findOrder(access);
  if (!found.success) return found;
  if (!matches(found.data, access)) return unavailable();
  const checkout = checkoutView(found.data);
  if (!checkout.success) return checkout;
  // Photos are decorative: a failed lookup shows the markers instead of failing the checkout.
  const photos = await deps.findItemPhotos([...new Set(checkout.data.items.map((item) => item.variantId))]);
  return ok({ checkout: checkout.data, photos: photos.success ? photos.data : new Map() });
}

type PreparedCustomer = Readonly<{ name: CustomerName; document: CustomerDocument | null; invoice: CheckoutInvoice | null }>;

/** The buyer's customer data checked before any lock: a bad document, razón social or name fails here, so nothing is written. */
function prepareCustomer(input: ConfirmOrderCheckoutInput): Result<PreparedCustomer, CheckoutError> {
  const name = input.buyer.name.trim();
  if (name.length < 1 || name.length > maxCustomerNameLength) return err({ code: "INVALID_BUYER", message: "Buyer name is required", field: "buyer.name" });
  const document = parseCheckoutDocument(input.buyer.document);
  if (!document.success) return document;
  const invoice = parseCheckoutInvoice(input.invoice);
  return invoice.success ? ok({ name: name as CustomerName, document: document.data, invoice: invoice.data }) : invoice;
}

/** Locks the buyer's WhatsApp contact before the order, as chat messages do. An order without a contact takes no contact lock. */
export async function lockOrderContact(access: CheckoutAccess, deps: Pick<CheckoutCustomerDependencies, "findOrderContact" | "lockContact">): Promise<Result<ContactId | null, CheckoutError>> {
  const contactId = await deps.findOrderContact(access);
  if (!contactId.success || contactId.data === null) return contactId;
  const locked = await deps.lockContact(contactId.data);
  return locked.success ? contactId : locked;
}

const failedStep = (step: CustomerWriteStep, number: OrderNumber) => (error: CheckoutError): CheckoutError => ({ ...error, customerWrite: { step, orderNumber: number } });
const sameBilling = (a: OrderBilling | null, b: OrderBilling | null | undefined) => JSON.stringify(a) === JSON.stringify(b ?? null);
const homeDeliveryOf = (delivery: OrderAggregate["delivery"] | CheckoutOrder["delivery"]) =>
  delivery?.method === "home" ? { districtCode: delivery.destination.districtCode as string, address: delivery.destination.address } : undefined;

type SettledCheckout = Readonly<{ customerId: CustomerId; billing: OrderBilling | null; outcome: CheckoutCustomerOutcome }>;

/**
 * The customer block of a confirmation, after every validation: resolve the customer by document or phone, tie the order to it,
 * move the WhatsApp contact off its empty customer, and decide the order's billing.
 */
async function settleBuyer(order: CheckoutOrder, access: CheckoutAccess, buyer: BuyerData, prepared: PreparedCustomer, contactId: ContactId | null,
  input: Pick<ConfirmOrderCheckoutInput, "favoritePaymentMethodId" | "invoiceNotAsked">, deps: CheckoutCustomerDependencies): Promise<Result<SettledCheckout, CheckoutError>> {
  const current = order.customerId ?? null;
  const settled = await deps.settleCheckoutCustomer({ current, document: prepared.document, phone: buyer.phone as unknown as SettleInput["phone"], name: prepared.name });
  if (!settled.success) return err(failedStep("settle_customer", order.number)(settled.error));
  const customerId = settled.data.customer.id;
  let contactMove: CheckoutCustomerOutcome["contactMove"] = null;
  if (customerId !== current) {
    const tied = await deps.setOrderCustomer(access, customerId);
    if (!tied.success) return err(failedStep("set_order_customer", order.number)(tied.error));
    if (current && contactId) {
      const moved = await deps.moveContactToCustomer({ contactId, from: current, to: customerId });
      if (!moved.success) return err(failedStep("move_contact", order.number)(moved.error));
      contactMove = { contactId, from: current, to: customerId, moved: moved.data.moved };
    }
  }
  // The hidden field of the private design's checkout: it defines the favorite once and never replaces one the customer already has.
  const favorite = input.favoritePaymentMethodId;
  if (favorite && settled.data.customer.favoritePaymentMethodId === null) {
    const set = await deps.setFavoritePaymentMethod({ customerId, paymentMethodId: favorite });
    if (!set.success) return err(failedStep("set_favorite_payment_method", order.number)(set.error));
  }
  const billing = decideCheckoutBilling({ invoice: prepared.invoice, document: prepared.document, buyerName: buyer.name,
    sellerBilling: order.billing, customerLastBilling: settled.data.customer.lastBilling, invoiceNotAsked: input.invoiceNotAsked });
  if (!sameBilling(billing, order.billing)) {
    const saved = await deps.saveOrderBilling(access, billing);
    if (!saved.success) return err(failedStep("save_billing", order.number)(saved.error));
  }
  const { outcome, written, phoneTaken } = settled.data;
  return ok({ customerId, billing, outcome: { customerId, outcome, written, phoneTaken, contactMove } });
}

/** The order was confirmed: its current home delivery and billing become the customer's last ones. */
async function rememberConfirmed(order: CheckoutOrder, settled: SettledCheckout, deps: CheckoutCustomerDependencies): Promise<Result<null, CheckoutError>> {
  const homeDelivery = homeDeliveryOf(order.delivery);
  const remembered = await deps.rememberOrderDetails({ customerId: settled.customerId, ...homeDelivery ? { homeDelivery } : {}, ...settled.billing ? { billing: settled.billing } : {} });
  return remembered.success ? remembered : err(failedStep("remember_details", order.number)(remembered.error));
}

export async function confirmOrderCheckout(input: ConfirmOrderCheckoutInput, access: CheckoutAccess, now: Date, deps: Omit<CheckoutDependencies, "findOrder">): Promise<Result<CheckoutMutation, CheckoutError>> {
  if (!accessSchema.safeParse(access).success || !z.date().safeParse(now).success) return unavailable();
  return deps.transaction<CheckoutMutation>(access.companyId, async () => {
    const contactId = await lockOrderContact(access, deps);
    if (!contactId.success) return contactId;
    const found = await deps.findOrderForUpdate(access);
    if (!found.success) return found;
    if (!matches(found.data, access) || !found.data.checkoutEnabledAt) return unavailable();
    const order = found.data;
    const view = checkoutView(order);
    if (!view.success) return view;
    if (order.cancelled) return err({ code: "ORDER_CANCELLED", message: "Order is cancelled" });
    if (order.checkoutConfirmedAt) return ok({ checkout: view.data, changed: false, fromCatalog: order.fromCatalog, customer: null });
    const buyer = parseBuyer({ name: input.buyer.name, phone: input.buyer.phone });
    if (!buyer.success) return buyer;
    const prepared = prepareCustomer(input);
    if (!prepared.success) return prepared;
    const total = checkExpectedTotal(input.expectedTotal, order.total);
    if (!total.success) return total;
    const settled = await settleBuyer(order, access, buyer.data, prepared.data, contactId.data, input, deps);
    if (!settled.success) return settled;
    const snapshot = { ...buyer.data, contactId: order.buyer?.contactId ?? null };
    const savedBuyer = await deps.saveBuyer(access, snapshot);
    if (!savedBuyer.success) return savedBuyer;
    const savedConfirmation = await deps.saveConfirmed(access, now);
    if (!savedConfirmation.success) return savedConfirmation;
    const remembered = await rememberConfirmed(order, settled.data, deps);
    if (!remembered.success) return remembered;
    const confirmed = checkoutView({ ...order, buyer: snapshot, checkoutConfirmedAt: now });
    return confirmed.success ? ok({ checkout: confirmed.data, changed: true, fromCatalog: order.fromCatalog, customer: settled.data.outcome }) : confirmed;
  });
}

export async function confirmCheckoutDelivery(input: ConfirmCheckoutDeliveryInput, access: CheckoutAccess, now: Date,
  deps: ConfirmCheckoutDeliveryDependencies): Promise<Result<CheckoutMutation, ConfirmCheckoutDeliveryError>> {
  if (!accessSchema.safeParse(access).success || !z.date().safeParse(now).success) return unavailable();
  return deps.transaction<CheckoutMutation>(access.companyId, async () => {
    const contactId = await lockOrderContact(access, deps);
    if (!contactId.success) return contactId;
    const found = await deps.findOrderForUpdate(access);
    if (!found.success) return found;
    if (!matches(found.data, access) || !found.data.checkoutEnabledAt) return unavailable();
    const order = found.data;
    const view = checkoutView(order);
    if (!view.success) return view;
    if (order.cancelled) return err({ code: "ORDER_CANCELLED", message: "Order is cancelled" });
    if (order.checkoutConfirmedAt) return ok({ checkout: view.data, changed: false, fromCatalog: order.fromCatalog, customer: null });
    const buyer = parseBuyer({ name: input.buyer.name, phone: input.buyer.phone });
    if (!buyer.success) return buyer;
    const prepared = prepareCustomer(input);
    if (!prepared.success) return prepared;
    if (!deliveryChangeSchema.safeParse(input.delivery).success)
      return err({ code: "INVALID_CHECKOUT", message: "Choose whether to keep or replace delivery" });
    let next = order;
    if (input.delivery.kind === "keep") {
      if (!order.delivery) return err({ code: "INVALID_CHECKOUT", message: "There is no delivery to keep" });
      const who = input.delivery.recipient;
      // A delivery that has already progressed keeps its recipient: the confirmation goes through without rewriting it.
      if (who && orderStateMachine.canSetDelivery(order).success && (order.delivery.recipient.name !== who.name || order.delivery.recipient.phone !== who.phone))
        next = { ...order, delivery: { ...order.delivery, recipient: { ...order.delivery.recipient, name: who.name, phone: who.phone } } as typeof order.delivery };
    } else {
      const allowed = orderStateMachine.canSetDelivery(order);
      if (!allowed.success) return allowed;
      const resolved = await resolveShippingCost(input.delivery.selection, { companyId: access.companyId, author: { kind: "buyer" } },
        order.total.currency, input.delivery.expectedPrice, deps);
      if (!resolved.success) return resolved;
      const offers = await deps.activeFreeDeliveries();
      if (!offers.success) return offers;
      const changed = orderStateMachine.setDelivery(order, { resolved: resolved.data });
      if (!changed.success) return changed;
      // The buyer is never asked about a lost free delivery: the total they compare already charges it.
      const settled = orderStateMachine.settleFreeDelivery(changed.data, offers.data);
      if (!settled.success) return settled;
      const dispatch = buyerDispatch(order, resolved.data.dispatch, input.delivery.dispatchDay);
      if (!dispatch.success) return err({ ...dispatch.error, refusal: { orderNumber: order.number,
        optionId: resolved.data.delivery.method === "store" ? null : resolved.data.delivery.pricing.optionId } });
      next = { ...settled.data, ...dispatch.data, companyName: order.companyName };
    }
    const total = checkExpectedTotal(input.expectedTotal, next.total);
    if (!total.success) return total;
    const savedDelivery = await persistDeliveryChange(order, next, deps);
    if (!savedDelivery.success) return savedDelivery;
    const settled = await settleBuyer(order, access, buyer.data, prepared.data, contactId.data, input, deps);
    if (!settled.success) return settled;
    const snapshot = { ...buyer.data, contactId: order.buyer?.contactId ?? null };
    const savedBuyer = await deps.saveBuyer(access, snapshot);
    if (!savedBuyer.success) return savedBuyer;
    const savedConfirmation = await deps.saveConfirmed(access, now);
    if (!savedConfirmation.success) return savedConfirmation;
    const confirmedOrder = { ...savedDelivery.data.order, companyName: order.companyName, buyer: snapshot, checkoutConfirmedAt: now };
    const remembered = await rememberConfirmed(confirmedOrder, settled.data, deps);
    if (!remembered.success) return remembered;
    const confirmed = checkoutView(confirmedOrder);
    return confirmed.success ? ok({ checkout: confirmed.data, changed: true, fromCatalog: order.fromCatalog, customer: settled.data.outcome }) : confirmed;
  });
}

export type CheckoutLookupInput = Readonly<{ kind: "document"; document: CustomerDocument }> | Readonly<{ kind: "phone"; phone: string }>;
/** A lookup answers the name (and, for a document, the phone) of one exact match; nothing else about the customer or the order leaves. */
export type CheckoutLookupMatch = Readonly<{ name: string; phone?: string | null }>;
export type CheckoutLookupStatus = "pending" | "confirmed" | "cancelled" | "not_enabled";
export type CheckoutLookupResult = Readonly<{ match: CheckoutLookupMatch | null; orderNumber: OrderNumber | null; state: CheckoutLookupStatus | "missing"; matched: boolean }>;
export type LookupCheckoutCustomerDependencies = Readonly<{
  /** One primary-key read of the confirmation, enable and cancel fields: it never loads the order. */
  findCheckoutState: (access: CheckoutAccess) => Promise<Result<Readonly<{ state: CheckoutLookupStatus; number: OrderNumber }> | null, CheckoutError>>;
  lookupCustomer: (input: Readonly<{ document: CustomerDocument } | { phone: string }>) => Promise<Result<Readonly<{ name: string; phone: string | null }> | null, CheckoutError>>;
}>;

/** The buyer's lookup on a pending checkout. A missing, other company's, confirmed or cancelled order and an unknown customer all answer the same no match. */
export async function lookupCheckoutCustomer(input: CheckoutLookupInput, access: CheckoutAccess, deps: LookupCheckoutCustomerDependencies): Promise<Result<CheckoutLookupResult, CheckoutError>> {
  const none = (state: CheckoutLookupResult["state"], orderNumber: OrderNumber | null): CheckoutLookupResult => ({ match: null, orderNumber, state, matched: false });
  if (!accessSchema.safeParse(access).success) return ok(none("missing", null));
  const found = await deps.findCheckoutState(access);
  if (!found.success) return found;
  if (!found.data) return ok(none("missing", null));
  if (found.data.state !== "pending") return ok(none(found.data.state, found.data.number));
  const customer = await deps.lookupCustomer(input.kind === "document" ? { document: input.document } : { phone: input.phone });
  if (!customer.success) return customer;
  const state = found.data.state;
  if (!customer.data) return ok(none(state, found.data.number));
  const match = input.kind === "document" ? { name: customer.data.name, phone: customer.data.phone } : { name: customer.data.name };
  return ok({ match, orderNumber: found.data.number, state, matched: true });
}
