import { z } from "zod";
import type { DispatchDate } from "@shared/dispatch-date";
import { arrivalDate, type TransitDays } from "@shared/dispatch-days";
import { ok, err } from "@shared/functional";
import type { Result } from "@shared/result";
import { compare, currencies, type Money } from "@shared/money";
import { internationalPhonePattern } from "@shared/phone";
import type { FreeDeliveryTerms } from "@shared/discounts";
import { billingDocumentNumberValid, maxBillingAddress, maxBillingName, type OrderBilling } from "@shared/orders-billing";
import { customerDocumentTypes, normalizeDocumentNumber } from "@shared/customer-identity";
import { orderSavings, type OrderSavings } from "@core/src/features/orders/domain/order-savings";
import type { CustomerDocument, CustomerId, DocumentNumber } from "@core/src/features/customers/domain/customer";
import type { DeliverySnapshot, TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, ContactId, OrderDiscounts, OrderId, OrderItem } from "@core/src/features/orders/domain/order";

export type OrderNumber = number & { readonly __brand: "OrderNumber" };
export type BuyerName = string & { readonly __brand: "BuyerName" };
export type PhoneNumber = string & { readonly __brand: "PhoneNumber" };
export type BuyerData = Readonly<{ name: BuyerName; phone: PhoneNumber }>;
export type OrderBuyer = Readonly<{ contactId: ContactId | null; name: string | null; phone: string | null }>;
export type ConfirmedBuyer = OrderBuyer & Readonly<{ phone: string }>;
export type CheckoutAccess = Readonly<{ companyId: CompanyId; orderId: OrderId }>;
/** The factura the buyer asks for. Same shape as `CheckoutInvoice` of `order-customer.ts`, which cannot be imported here without a cycle. */
export type CheckoutInvoiceData = Readonly<{ taxId: DocumentNumber; name: string; address: string | null }>;
/** The buyer's own data: name, phone and the optional personal document. */
export type CheckoutBuyer = BuyerData & Readonly<{ document?: CustomerDocument | null }>;
/** The order's customer as it is now: name, phone and personal document, each null when unknown. */
export type CheckoutCustomerData = Readonly<{ name: string | null; phone: string | null; document: CustomerDocument | null; lastDelivery: CheckoutLastDelivery | null }>;
/** The recipient's document of the customer's last delivery, when it had one. */
type LastRecipientDocument = Readonly<{ documentType: CustomerDocument["type"]; document: string }>;
/** The customer's last home or agency delivery: what the checkout starts from when the order has no delivery. */
export type CheckoutLastDelivery =
  | Readonly<{ method: "home"; districtCode: string; address: string; recipientDocument: LastRecipientDocument | null }>
  | Readonly<{ method: "agency"; districtCode: string; agencyId: string; recipientDocument: LastRecipientDocument | null }>;
export type CheckoutField = "buyer.name" | "buyer.document.number" | "invoice.taxId" | "invoice.name";
/** The customer write that failed, so the caller logs `customer_write_failed` with the order number (never the order id). */
export type CustomerWriteStep = "settle_customer" | "set_order_customer" | "move_contact" | "save_billing" | "remember_details" | "set_favorite_payment_method";
export type CheckoutError = Readonly<{
  code: "CHECKOUT_UNAVAILABLE" | "ORDER_CANCELLED" | "INVALID_BUYER" | "TOTAL_CHANGED" | "INVALID_CHECKOUT" | "PERSISTENCE_UNAVAILABLE";
  message: string;
  /** With `INVALID_BUYER`: the field the buyer must correct. */
  field?: CheckoutField;
  customerWrite?: Readonly<{ step: CustomerWriteStep; orderNumber: OrderNumber }>;
}>;
export type CheckoutDelivery = DeliverySnapshot extends infer Snapshot ? Snapshot extends DeliverySnapshot ? Omit<Snapshot, "recordedBy"> : never : never;
export type CheckoutOrder = Readonly<{
  id: OrderId;
  companyId: CompanyId;
  companyName: string;
  number: OrderNumber;
  buyer: OrderBuyer | null;
  /** The order's customer and billing data, as the seller left them. */
  customerId?: CustomerId | null;
  /** The current data of the order's customer, the checkout's prefill when the order's own buyer data is missing. */
  customer?: CheckoutCustomerData | null;
  billing: OrderBilling | null;
  items: readonly OrderItem[];
  itemsTotal: Money;
  /** The order's discounts, when it has them. */
  discounts?: OrderDiscounts;
  total: Money;
  delivery: DeliverySnapshot | null;
  deliveryCost: Money | null;
  /** The day of dispatch and the transit time agreed with the delivery. */
  scheduledDispatchDate?: DispatchDate | null;
  deliveryTransitDays?: TransitDays | null;
  cancelled: boolean;
  checkoutEnabledAt: Date | null;
  checkoutConfirmedAt: Date | null;
  fromCatalog: boolean;
  taxSubmissionLock: TaxSubmissionLock | null;
}>;
export type CheckoutState =
  | Readonly<{ kind: "not_enabled" }>
  | Readonly<{ kind: "pending" }>
  | Readonly<{ kind: "confirmed"; confirmedAt: Date }>
  | Readonly<{ kind: "cancelled" }>;
export type CheckoutView = Readonly<{
  companyName: string;
  number: OrderNumber;
  /** `document` and `invoice` are the seller's prefill, only while pending: a personal billing document and a tax billing. */
  buyer: Readonly<{ name: string | null; phone: string | null; document?: CustomerDocument }> | null;
  invoice?: CheckoutInvoiceData;
  /** The customer's last home or agency delivery, only while pending and when the order has no delivery of its own. */
  lastDelivery?: CheckoutLastDelivery;
  items: readonly (Pick<OrderItem, "variantId" | "productName" | "variantAttributes" | "sku" | "quantity" | "unitPrice" | "subtotal"> &
    Readonly<{ regularUnitPrice?: Money }>)[];
  itemsTotal: Money;
  /** The order discount, absent without one. */
  discountAmount?: Money;
  /** What is charged for the delivery, only when it is free. */
  deliveryCharge?: Money;
  /** The terms of the free delivery the order has, for core to quote with; never part of the public checkout. */
  freeDelivery?: FreeDeliveryTerms;
  total: Money;
  delivery: CheckoutDelivery | null;
  deliveryCost: Money | null;
  /** What the order saves, absent when it saves nothing or is cancelled. */
  savings?: OrderSavings;
  /** The dispatch day and arrival date, only when there is an arrival date: a day the seller noted without one stays internal. */
  dispatch?: Readonly<{ day: DispatchDate; arrival: DispatchDate }>;
  state: Exclude<CheckoutState, { kind: "not_enabled" }>;
}>;

const numberSchema = z.number().int().safe().min(1001);
const buyerSchema = z.strictObject({ name: z.string().trim().min(1), phone: z.string().regex(internationalPhonePattern) });
const amounts = z.strictObject({ amount: z.number().finite().nonnegative().refine((value) => /^\d+(?:\.\d{1,2})?$/.test(String(value))), currency: z.enum(currencies) });
const dates = z.object({ checkoutEnabledAt: z.date().nullable(), checkoutConfirmedAt: z.date().nullable() })
  .refine((value) => value.checkoutConfirmedAt === null || value.checkoutEnabledAt !== null);

export function parseOrderNumber(value: unknown): Result<OrderNumber, CheckoutError> {
  const parsed = numberSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as OrderNumber) : err({ code: "INVALID_CHECKOUT", message: "Invalid order number" });
}

export function parseBuyer(value: unknown): Result<BuyerData, CheckoutError> {
  const parsed = buyerSchema.safeParse(value);
  return parsed.success ? ok({ name: parsed.data.name as BuyerName, phone: parsed.data.phone as PhoneNumber })
    : err({ code: "INVALID_BUYER", message: "Buyer name and international phone are required" });
}

/** The factura the buyer asks for: a valid RUC and a razón social; the fiscal address is optional and blank means none. */
export function parseCheckoutInvoice(value: Readonly<{ taxId: string; name: string; address: string | null }> | null | undefined): Result<CheckoutInvoiceData | null, CheckoutError> {
  if (!value) return ok(null);
  const taxId = value.taxId.replace(/\s+/g, "");
  const name = value.name.trim();
  const address = value.address?.trim() || null;
  if (!billingDocumentNumberValid("tax_id", taxId)) return err({ code: "INVALID_BUYER", message: "Invalid tax identifier", field: "invoice.taxId" });
  if (name.length < 1 || name.length > maxBillingName || (address !== null && address.length > maxBillingAddress))
    return err({ code: "INVALID_BUYER", message: "The invoice needs a business name", field: "invoice.name" });
  return ok({ taxId: taxId as DocumentNumber, name, address });
}

/** The buyer's personal document: one of the three personal types, normalized (no spaces, uppercase) and in the format of its type. A RUC is never a personal document. */
export function parseCheckoutDocument(value: Readonly<{ type: string; number: string }> | null | undefined): Result<CustomerDocument | null, CheckoutError> {
  if (!value) return ok(null);
  const type = customerDocumentTypes.find((candidate) => candidate === value.type);
  const number = normalizeDocumentNumber(value.number);
  return type && billingDocumentNumberValid(type, number) ? ok({ type, number: number as DocumentNumber })
    : err({ code: "INVALID_BUYER", message: "Invalid personal document", field: "buyer.document.number" });
}

/** The longest name a customer takes (the buyer name has no limit of its own). */
export const maxCustomerNameLength = 120;

/** What the seller entered as billing, as the checkout's prefill: a personal document for «Documento», a RUC for «Necesito factura». */
function billingPrefill(billing: OrderBilling | null): Readonly<{ document?: CustomerDocument; invoice?: CheckoutInvoiceData }> {
  if (!billing) return {};
  if (billing.documentType === "tax_id") return { invoice: { taxId: billing.number as DocumentNumber, name: billing.name, address: billing.address } };
  return { document: { type: billing.documentType, number: billing.number as DocumentNumber } };
}

export function checkoutState(order: Pick<CheckoutOrder, "checkoutEnabledAt" | "checkoutConfirmedAt" | "cancelled" | "buyer">): Result<CheckoutState, CheckoutError> {
  if (!dates.safeParse(order).success || (order.checkoutConfirmedAt && (!order.buyer || !parseBuyer({ name: order.buyer.name, phone: order.buyer.phone }).success)))
    return err({ code: "INVALID_CHECKOUT", message: "Invalid stored checkout state" });
  if (order.cancelled) return ok({ kind: "cancelled" });
  if (order.checkoutEnabledAt === null) return ok({ kind: "not_enabled" });
  return ok(order.checkoutConfirmedAt ? { kind: "confirmed", confirmedAt: order.checkoutConfirmedAt } : { kind: "pending" });
}

function publicDelivery(snapshot: DeliverySnapshot): CheckoutDelivery {
  const { recordedBy, ...delivery } = snapshot;
  void recordedBy;
  return delivery;
}

function publicDispatch({ scheduledDispatchDate: day, deliveryTransitDays: transit }: CheckoutOrder): CheckoutView["dispatch"] {
  return day && transit !== undefined && transit !== null ? { day, arrival: arrivalDate(day, transit) } : undefined;
}

export function checkoutView(order: CheckoutOrder): Result<CheckoutView, CheckoutError> {
  const state = checkoutState(order);
  if (!state.success) return state;
  if (!order.checkoutEnabledAt || state.data.kind === "not_enabled") return err({ code: "CHECKOUT_UNAVAILABLE", message: "Checkout is unavailable" });
  const delivery = order.delivery ? publicDelivery(order.delivery) : null;
  const pending = state.data.kind === "pending";
  const prefill = pending ? billingPrefill(order.billing) : {};
  const customer = pending ? order.customer ?? null : null;
  const name = order.buyer?.name ?? customer?.name ?? null;
  const phone = order.buyer?.phone ?? customer?.phone ?? null;
  const document = prefill.document ?? customer?.document ?? undefined;
  const dispatch = publicDispatch(order);
  const savings = orderSavings(order);
  return ok({ companyName: order.companyName, number: order.number,
    buyer: order.buyer || name || phone || document ? { name, phone, ...document ? { document } : {} } : null,
    ...prefill.invoice ? { invoice: prefill.invoice } : {},
    ...!delivery && customer?.lastDelivery ? { lastDelivery: customer.lastDelivery } : {},
    items: order.items.map(({ variantId, productName, variantAttributes, sku, quantity, unitPrice, subtotal, discounts }) => ({ variantId, productName, variantAttributes, sku, quantity, unitPrice, subtotal,
      ...discounts && discounts.regularUnitPrice.amount > unitPrice.amount ? { regularUnitPrice: discounts.regularUnitPrice } : {} })),
    itemsTotal: order.itemsTotal, ...order.discounts?.order ? { discountAmount: order.discounts.order.amount } : {},
    ...order.discounts?.freeDelivery ? { deliveryCharge: { amount: 0, currency: order.total.currency }, freeDelivery: order.discounts.freeDelivery } : {}, delivery, deliveryCost: order.deliveryCost, ...dispatch ? { dispatch } : {}, total: order.total, ...state.data.kind !== "cancelled" && savings.withDelivery.amount > 0 ? { savings } : {}, state: state.data });
}

export function canAccessBuyerPayment(order: Pick<CheckoutOrder, "checkoutEnabledAt" | "checkoutConfirmedAt" | "cancelled" | "buyer">): Result<null, CheckoutError> {
  const state = checkoutState(order);
  if (!state.success) return state;
  if (state.data.kind === "cancelled") return err({ code: "ORDER_CANCELLED", message: "Order is cancelled" });
  if (state.data.kind === "not_enabled") return err({ code: "CHECKOUT_UNAVAILABLE", message: "Checkout is unavailable" });
  if (state.data.kind === "pending") return err({ code: "CHECKOUT_UNAVAILABLE", message: "Confirm checkout before paying" });
  return ok(null);
}

export function checkExpectedTotal(expected: Money, current: Money): Result<null, CheckoutError> {
  if (!amounts.safeParse(expected).success || !amounts.safeParse(current).success)
    return err({ code: "INVALID_CHECKOUT", message: "Invalid checkout amount" });
  const compared = compare(expected)(current);
  return compared.success && compared.data === 0 ? ok(null) : err({ code: "TOTAL_CHANGED", message: "Review the current total before confirming" });
}
