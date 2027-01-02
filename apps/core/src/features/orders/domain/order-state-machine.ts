import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { OrderBilling } from "@shared/orders-billing";
import { parseOrderNumber, type OrderNumber, type OrderBuyer } from "@core/src/features/orders/domain/checkout";
import { add, compare, currencies, isCurrency, subtract, type Currency, type Money } from "@shared/money";
import { freeDeliveryFor, orderDiscountAmount, priceLine, spreadOrderDiscount, type FreeDeliveryTerms, type Promotion } from "@shared/discounts";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { type DispatchDate } from "@shared/dispatch-date";
import { z } from "zod";
import { buildOrder, type RegisterShiftId, orderShareOf, regularUnitPriceOf, type LineDiscounts, type ManualDiscount, type OrderDiscounts, type BuildOrderInput, type BuildOrderError, type CompanyId, type MentionedPrice, type OrderId, type OrderItem, type OrderItemId, type PositiveInteger, type UserId } from "@core/src/features/orders/domain/order";
import { parsePayment, rejectPayment, voidPayment, type ConfirmedPayment, type Payment, type Rejection, type RejectedPayment, type ReportedPayment } from "@core/src/features/orders/domain/payment";
import { countries } from "@shared/country";
import type { DeliveryDistrict, DistrictCode, DistrictError } from "@shared/locations";
import type { QuotationId, DeliveryRateId, DeliveryOptionId, DeliveryPayment, DeliveryExtraFee, DeliveryAgencyId, DeliverySettingsVersion, ResolvedDeliveryRate, CourierId } from "@core/src/features/delivery-settings";
import type { PickupPoint } from "@core/src/features/delivery-settings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CustomerId } from "@core/src/features/customers/domain/customer";
import type { ContactDetails } from "@core/src/features/contacts";
import type { OfferedDispatch, TransitDays } from "@shared/dispatch-days";

export type OrderStatus = "active" | "cancelled" | "completed";
export type PaymentStatus = "pending" | "paid";
export type DeliveryStatus = "pending" | "shipped" | "delivered";
export type { Payment, PaymentKind, WalletProvider } from "@core/src/features/orders/domain/payment";
export type DocumentType = "national_id" | "passport" | "foreign_id";
export type Recipient = Readonly<{ name: string; phone: string; identity: { kind: "absent" } | { kind: "document"; documentType: DocumentType; document: string } }>;
export type AgencyRecipient = Readonly<Omit<Recipient, "identity"> & { identity: Extract<Recipient["identity"], { kind: "document" }> }>;
export type { CourierId, PickupPoint } from "@core/src/features/delivery-settings";
export type { DeliveryAgencyId } from "@core/src/features/delivery-settings";
export type HomeDestination = Readonly<{ address: string; district: string; instructions: string | null }>;
export type DeliveryAuthor = Readonly<{ kind: "seller"; userId: UserId }> | Readonly<{ kind: "buyer" }>;
export type RatedDeliverySelection =
  | Readonly<{ method: "home"; recipient: Recipient; rateId: DeliveryRateId;
      destination: Readonly<{ districtCode: DistrictCode; address: string; instructions: string | null }> }>
  | Readonly<{ method: "agency"; recipient: AgencyRecipient; rateId: DeliveryRateId; districtCode: DistrictCode; agencyId: DeliveryAgencyId }>
  | Readonly<{ method: "store"; recipient: Recipient }>;
export type { DeliveryPayment, DeliveryExtraFee } from "@core/src/features/delivery-settings";
export type DeliveryPricing = Readonly<{ quotationId: QuotationId; rateId: DeliveryRateId; optionId: DeliveryOptionId; settingsVersion: DeliverySettingsVersion;
  deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null }>;
export type SnapshotAgency = Readonly<{ id: DeliveryAgencyId; name: string; address: string; location: DeliveryDistrict }>;
export type DeliverySnapshot = Readonly<{ recordedBy: DeliveryAuthor }> & (
  | Readonly<{ method: "home"; recipient: Recipient; destination: HomeDestination & DeliveryDistrict; pricing: DeliveryPricing }>
  | Readonly<{ method: "agency"; recipient: AgencyRecipient; destination: DeliveryDistrict; pricing: DeliveryPricing;
      courier: Readonly<{ id: CourierId; name: string }>; agency: SnapshotAgency }>
  | Readonly<{ method: "store"; recipient: Recipient; pickupPoint: PickupPoint; settingsVersion: DeliverySettingsVersion }>
);
/** Set while the order has a live sale document: `in_doubt` covers a sale document that is pending or unconfirmed. Orders knows nothing else about the sale document. */
export type TaxSubmissionLock = Readonly<{ saleDocumentId: string; status: "issued" | "in_doubt" }>;
const taxSubmissionLockSchema = z.strictObject({ saleDocumentId: z.uuid(), status: z.enum(["issued", "in_doubt"]) });
/** Stored value to TaxSubmissionLock; anything that is not exactly `{ saleDocumentId, status }` is invalid stored data. */
export function parseTaxSubmissionLock(value: unknown): Result<TaxSubmissionLock, AggregateValidationError> {
  const parsed = taxSubmissionLockSchema.safeParse(value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_ORDER", message: "Invalid stored tax submission lock" });
}
/** Both exist or neither does: only an in-store sale has them. */
export type InStoreOrigin = Readonly<{ shiftId: RegisterShiftId; cashierId: UserId }>;
export type OrderAggregate = Readonly<{
  number: OrderNumber;
  id: OrderId;
  companyId: CompanyId;
  /** The branch it was sold in; fixed at creation. */
  branchId: BranchId;
  /** null only for catalog orders, which have no creating user. */
  sellerId: UserId | null;
  fromCatalog: boolean;
  buyer: OrderBuyer | null;
  /** The current number and username of the buyer's contact; null when the order has no buyer contact. */
  buyerContact: ContactDetails | null;
  /** Chat que originó la orden; ausente o null en órdenes manuales. */
  chatId?: ChatId | null;
  /** The buyer's message that marked the order as delivered; absent or null when a person did. Internal: the order JSON only says that a message did. */
  deliveredMessageId?: ChatMessageId | null;
  /** Set when the seller's voucher marked the order as sent, with the courier's name in the catalog; absent or null when a person did. */
  shipmentVoucher?: Readonly<{ courierName: string }> | null;
  /** The customer of the order's buyer, read from `Order.customerId`. Internal: the order JSON never exposes it. Absent or null while the order has none. */
  customerId?: CustomerId | null;
  /** The register shift an in-store sale was charged in and who charged it; absent or null for every other order. Internal: the order JSON never exposes it. */
  inStore?: InStoreOrigin | null;
  checkoutEnabledAt: Date | null;
  checkoutConfirmedAt: Date | null;
  createdAt: Date;
  scheduledDispatchDate: DispatchDate | null;
  /** The transit time agreed for the delivery: with the day, it gives the arrival date. Null without one. */
  deliveryTransitDays: TransitDays | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  completedAt: Date | null;
  cancelled: boolean;
  /** Set once when the order is cancelled and never cleared: `cancelled` is true exactly when it is set. */
  cancelledAt: Date | null;
  items: readonly [OrderItem, ...OrderItem[]];
  payments: readonly Payment[];
  delivery: DeliverySnapshot | null;
  deliveryStatus: DeliveryStatus;
  stockDeducted: boolean;
  /** Time of the first stock deduction, kept when a cancelled order's stock is restored: `stockDeducted` implies it, not the converse. */
  stockDeductedAt: Date | null;
  /** The warehouse the stock was deducted from, set by the first deduction; `stockDeducted` implies it. */
  stockWarehouseId: WarehouseId | null;
  itemsTotal: Money;
  /** null: no price agreed (only paid at destination); never zero. */
  deliveryCost: Money | null;
  deliveryCharge: Money;
  /** The part of the extra fee the business collects: the fee amount when prepaid, zero otherwise. */
  extraFeeCharge: Money;
  total: Money;
  /** The order discount and the free delivery given. `itemsTotal` is the sum of the lines, before the order discount. */
  discounts?: OrderDiscounts;
  /** The zone of the delivery option when the delivery was set, part of what was agreed; null for a store pickup. */
  deliveryZoneId?: string | null;
  /** null for every order built here; only invoicing sets it, through the orders capability. */
  taxSubmissionLock: TaxSubmissionLock | null;
  /** The buyer's billing data, the prefill of a boleta or factura; changed only with the customer. */
  billing: OrderBilling | null;
}>;
/** What invoicing reads of an order. Payments are not part of it: they never block issuing. */
export type OrderForSaleDocument = Pick<OrderAggregate, "id" | "number" | "cancelled" | "items" | "delivery" | "deliveryCharge" | "extraFeeCharge" | "total" | "taxSubmissionLock">;
export type PaymentSummary = Readonly<{ status: PaymentStatus; paidAmount: Money; balanceDue: Money; overpaidAmount: Money }>;
export type OrderLifecycle =
  | Readonly<{ status: "active"; completedAt: null }>
  | Readonly<{ status: "cancelled"; completedAt: null }>
  | Readonly<{ status: "completed"; completedAt: Date }>;
export type OrderDomainError =
  | Readonly<{ code: "INVALID_ORDER" | "INVALID_PAYMENT" | "CURRENCY_MISMATCH" | "PAYMENT_CONFLICT" | "INVALID_TRANSITION" | "DELIVERY_LOCKED" | "PAYMENT_REQUIRED" | "STOCK_NOT_DEDUCTED" | "ORDER_CANCELLED"; message: string }>
  /** Money above the pending balance is settled with the buyer outside Yoyos; the client needs the balance to say how much is left. */
  | Readonly<{ code: "PAYMENT_EXCEEDS_BALANCE"; message: string; balanceDue: Money }>;
/** `cost` is null when the courier charges the receiver an amount nobody agreed on: never zero. `zoneId` is that of the chosen option. */
export type ResolvedDelivery = Readonly<{ delivery: DeliverySnapshot; cost: Money | null; zoneId?: string | null;
  /** The days of the chosen option and their transit time; null without dispatch days or at store pickup. */
  dispatch: OfferedDispatch | null }>;
export type SetDeliveryChange = Readonly<{ resolved: ResolvedDelivery }>;
export type StockDeductionPlan =
  | Readonly<{ kind: "none"; reason: "already_deducted" | "not_requested"; nextOrder: OrderAggregate }>
  | Readonly<{ kind: "deduct"; nextOrder: OrderAggregate }>;
export type CancelledOrder = OrderAggregate & Readonly<{ cancelled: true; cancelledAt: Date; deliveryStatus: "pending"; deliveredAt: null; completedAt: null }>;
export type AggregateValidationError = Readonly<{ code: "INVALID_ORDER" | "INVALID_PAYMENT" | "CURRENCY_MISMATCH"; message: string }>;
export type CancellationDomainError = AggregateValidationError | Readonly<{ code: "INVALID_TRANSITION"; message: string }>;
export type CancellationPlan = Readonly<{ nextOrder: CancelledOrder; emitOrderCancelled: boolean }>;
export type BuildPendingOrderInput = Omit<BuildOrderInput, "sellerId"> & Readonly<{ sellerId: UserId | null; number: OrderNumber; branchId: BranchId; scheduledDispatchDate?: DispatchDate }>;
export type BuildPendingCatalogOrderInput = Omit<BuildPendingOrderInput, "sellerId">;
export type DispatchScheduleChange = Pick<OrderAggregate, "scheduledDispatchDate" | "deliveryTransitDays">;
export type FulfillmentChange = Pick<OrderAggregate, "deliveryStatus" | "shippedAt" | "deliveredAt" | "completedAt">;

/** Derived, never stored: an order with a register shift comes from the store. A stored row says it with `registerShiftId`. */
export function orderSource(order: Readonly<{ fromCatalog: boolean; chatId?: string | null; inStore?: InStoreOrigin | null; registerShiftId?: string | null }>) {
  if (order.inStore || order.registerShiftId) return "in_store" as const;
  return order.fromCatalog ? "catalog" as const : order.chatId ? "whatsapp" as const : "manual" as const;
}

export function buildPendingOrder(input: BuildPendingOrderInput): Result<OrderAggregate, BuildOrderError> {
  // Only an order that comes from a chat may have no seller: the database refuses it for any other.
  if (input.sellerId !== null && !input.sellerId) return err({ code: "INVALID_ORDER", message: "Order requires a seller" });
  return newPendingOrder(input, false);
}

/** A catalog order has no seller until someone takes it. */
export function buildPendingCatalogOrder(input: BuildPendingCatalogOrderInput): Result<OrderAggregate, BuildOrderError> {
  return newPendingOrder({ ...input, sellerId: null }, true);
}

function newPendingOrder(input: BuildOrderInput & Pick<BuildPendingOrderInput, "number" | "branchId" | "scheduledDispatchDate">, fromCatalog: boolean): Result<OrderAggregate, BuildOrderError> {
  if (!parseOrderNumber(input.number).success) return err({ code: "INVALID_ORDER", message: "Invalid order number" });
  const built = buildOrder(input);
  if (!built.success) return built;
  const snapshot = built.data;
  if (snapshot.total.amount <= 0) return err({ code: "INVALID_ORDER", message: "The products must charge something" });
  const zero: Money = { amount: 0, currency: snapshot.total.currency };
  return ok({ number: input.number, id: snapshot.id, companyId: snapshot.companyId, branchId: input.branchId, sellerId: snapshot.sellerId,
    buyer: snapshot.customer.kind === "contact" ? { contactId: snapshot.customer.contactId, name: snapshot.customer.name, phone: snapshot.customer.phone }
      : snapshot.customer.kind === "buyer" ? { contactId: null, name: snapshot.customer.name, phone: snapshot.customer.phone } : null,
    fromCatalog, checkoutEnabledAt: new Date(input.createdAt), checkoutConfirmedAt: null, items: snapshot.items, total: snapshot.total,
    createdAt: new Date(input.createdAt), scheduledDispatchDate: input.scheduledDispatchDate ?? null, deliveryTransitDays: null, shippedAt: null, deliveredAt: null, completedAt: null, cancelled: false, cancelledAt: null,
    payments: [], delivery: null, deliveryStatus: "pending", stockDeducted: false, stockDeductedAt: null, stockWarehouseId: null,
    itemsTotal: snapshot.total, deliveryCost: zero, deliveryCharge: zero, extraFeeCharge: zero, taxSubmissionLock: null, billing: null, buyerContact: null });
}

const maxCents = 999999999999999n;
const moneyAmount = z.number().finite().refine((value) => /^\d+(?:\.\d{1,2})?$/.test(value.toString()) &&
  BigInt(value.toFixed(2).replace(".", "")) <= maxCents);
const requiredText = z.string().trim().min(1);
const identity = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("absent") }),
  z.strictObject({ kind: z.literal("document"), documentType: z.enum(["national_id", "passport", "foreign_id"]), document: requiredText }),
]);
const recipient = z.strictObject({ name: requiredText, phone: requiredText, identity });
const documentedRecipient = z.strictObject({ name: requiredText, phone: requiredText,
  identity: z.strictObject({ kind: z.literal("document"), documentType: z.enum(["national_id", "passport", "foreign_id"]), document: requiredText }) });
const homeDestination = z.strictObject({ address: requiredText.max(500), district: requiredText.max(120), instructions: requiredText.max(1000).nullable() });
const pickupPoint = z.strictObject({ name: requiredText.max(120), address: requiredText.max(500), instructions: requiredText.max(1000).nullable() });
const recordedBy = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("seller"), userId: requiredText.transform((value) => value as UserId) }),
  z.strictObject({ kind: z.literal("buyer") }),
]);
const rateId = z.uuid().transform(value => value as DeliveryRateId);
// The shape of a district code. Whether the district exists depends on the company's country: delivery settings decides it.
const districtCodeShape = /^\d{6}$/;
const ratedSelection = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), recipient, rateId, destination: z.strictObject({ districtCode: z.string(),
    address: requiredText.max(500), instructions: z.string().trim().max(1000).nullable().transform(value => value || null) }) }),
  z.strictObject({ method: z.literal("agency"), recipient: documentedRecipient, rateId, districtCode: z.string(),
    agencyId: z.uuid().transform(value => value as DeliveryAgencyId) }),
  z.strictObject({ method: z.literal("store"), recipient }),
]);
export function parseRatedDeliverySelection(value: unknown): Result<RatedDeliverySelection, OrderDomainError | DistrictError> {
  const parsed = ratedSelection.safeParse(value);
  if (!parsed.success) return err({ code: "INVALID_ORDER", message: "Invalid rated delivery selection" });
  const selection = parsed.data;
  if (selection.method === "store") return ok(selection);
  const code = selection.method === "home" ? selection.destination.districtCode : selection.districtCode;
  if (!districtCodeShape.test(code)) return err({ code: "INVALID_DISTRICT", message: "Select a district from the catalog" });
  const districtCode = code as DistrictCode;
  return selection.method === "home" ? ok({ ...selection, destination: { ...selection.destination, districtCode } })
    : ok({ ...selection, districtCode });
}

export function buildRatedDeliverySnapshot(selection: Exclude<RatedDeliverySelection, { method: "store" }>, rate: ResolvedDeliveryRate,
  author: DeliveryAuthor): Result<DeliverySnapshot, OrderDomainError | DistrictError> {
  if (rate.method !== selection.method || rate.rateId !== selection.rateId)
    return err({ code: "INVALID_ORDER", message: "Resolved rate differs from delivery selection" });
  const code = selection.method === "home" ? selection.destination.districtCode : selection.districtCode;
  const { destination } = rate;
  if (destination.districtCode !== code) return err({ code: "INVALID_ORDER", message: "Resolved district differs from delivery selection" });
  const pricing: DeliveryPricing = { quotationId: rate.quotationId, rateId: rate.rateId, optionId: rate.optionId, settingsVersion: rate.settingsVersion,
    deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee };
  if (selection.method === "home")
    return parseDeliverySnapshot({ method: "home", recipient: selection.recipient, destination: { ...destination, address: selection.destination.address, instructions: selection.destination.instructions }, pricing, recordedBy: author });
  if (rate.method !== "agency" || rate.agency.id !== selection.agencyId)
    return err({ code: "INVALID_ORDER", message: "Resolved agency differs from delivery selection" });
  return parseDeliverySnapshot({ method: "agency", recipient: selection.recipient, destination, courier: rate.courier,
    agency: { id: rate.agency.id, name: rate.agency.name, address: rate.agency.address, location: rate.agency.location }, pricing, recordedBy: author });
}

const settingsVersion = z.number().int().min(0).max(2147483647).transform(value => value as DeliverySettingsVersion);
const pricing = z.strictObject({ quotationId: z.uuid().transform(value => value as QuotationId),
  rateId: z.uuid().transform(value => value as DeliveryRateId), optionId: z.uuid().transform(value => value as DeliveryOptionId), settingsVersion,
  deliveryPayment: z.enum(["prepaid", "at_destination"]),
  extraFee: z.strictObject({ name: requiredText.max(40), amount: z.strictObject({ amount: z.number().positive(), currency: z.enum(currencies) }), payment: z.enum(["prepaid", "at_destination"]) }).nullable() });
// A frozen snapshot is checked by shape: its names and codes came from the catalog of the company's country.
const districtSnapshot = z.strictObject({ country: z.enum(countries),
  districtCode: z.string().regex(districtCodeShape).transform(value => value as DistrictCode),
  district: requiredText.max(120), province: requiredText.max(120), department: requiredText.max(120) });
const ratedAgency = { method: z.literal("agency"), recipient: documentedRecipient, destination: districtSnapshot, pricing, recordedBy,
  courier: z.strictObject({ id: z.uuid().transform(value => value as CourierId), name: requiredText.max(120) }),
  agency: z.strictObject({ id: z.uuid().transform(value => value as DeliveryAgencyId), name: requiredText.max(120), address: requiredText.max(500), location: districtSnapshot }) };
const delivery = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), recipient, destination: homeDestination.extend(districtSnapshot.shape), pricing, recordedBy }),
  z.strictObject(ratedAgency),
  z.strictObject({ method: z.literal("store"), recipient, pickupPoint, settingsVersion, recordedBy }),
]);
export function parseDeliverySnapshot(value: unknown): Result<DeliverySnapshot, OrderDomainError> {
  const parsed = delivery.safeParse(value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_ORDER", message: "Invalid delivery snapshot" });
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate = (date: Date) => date instanceof Date && Number.isFinite(date.getTime());
const failure = <Code extends Exclude<OrderDomainError, { code: "PAYMENT_EXCEEDS_BALANCE" }>["code"]>(code: Code, message: string): Result<never, Readonly<{ code: Code; message: string }>> => err({ code, message });
const validMoney = (value: Money, positive: boolean) => isCurrency(value?.currency) && moneyAmount.safeParse(value?.amount).success && (!positive || value.amount > 0);

export function validateDeliveryCost(cost: Money, currency: Currency): Result<Money, OrderDomainError> {
  if (!validMoney(cost, false)) return failure("INVALID_ORDER", "Invalid delivery cost");
  return cost.currency === currency ? ok(cost) : failure("CURRENCY_MISMATCH", "Delivery currency differs from order");
}

/** The products after the order discount: what the total adds the delivery and the extra fee to. */
function productsOf(order: Pick<OrderAggregate, "itemsTotal" | "discounts">) {
  const discount = order.discounts?.order;
  return discount ? subtract(discount.amount)(order.itemsTotal) : ok(order.itemsTotal);
}

/** The order discount charges something and is what its lines carry; a free delivery means a prepaid cost charged at 0. */
function validDiscounts(order: OrderAggregate): boolean {
  const discount = order.discounts?.order ?? null;
  const shares = order.items.reduce((sum, item) => sum + Math.round(orderShareOf(item).amount * 100), 0);
  if (discount === null ? shares !== 0 : !validMoney(discount.amount, true) || discount.amount.currency !== order.itemsTotal.currency ||
    shares !== Math.round(discount.amount.amount * 100) || discount.amount.amount >= order.itemsTotal.amount) return false;
  return !order.discounts?.freeDelivery || (deliveryPaymentOf(order.delivery) === "prepaid" && order.deliveryCost !== null &&
    order.deliveryCost.amount > 0 && order.deliveryCharge.amount === 0);
}

function paymentSummary(order: OrderAggregate): Result<PaymentSummary, AggregateValidationError> {
  if (!uuid.test(order.id) || !uuid.test(order.companyId) || (order.sellerId === null ? !order.fromCatalog && !order.chatId : !order.sellerId) || !order.items.length ||
    (order.delivery !== null && !delivery.safeParse(order.delivery).success) ||
    !validMoney(order.total, true) || !validMoney(order.itemsTotal, true) || !validDiscounts(order) || (order.deliveryCost !== null && !validMoney(order.deliveryCost, false)) || !validMoney(order.deliveryCharge, false) || !validMoney(order.extraFeeCharge, false) ||
    order.extraFeeCharge.currency !== order.total.currency || order.extraFeeCharge.amount !== extraFeeChargeFor(extraFeeOf(order.delivery), order.total.currency).amount ||
    order.itemsTotal.currency !== order.total.currency || (order.deliveryCost !== null && order.deliveryCost.currency !== order.total.currency) || order.deliveryCharge.currency !== order.total.currency ||
    (order.delivery === null && (order.deliveryCost === null || order.deliveryCost.amount !== 0 || order.deliveryCharge.amount !== 0)) ||
    (order.deliveryCost === null && (order.delivery === null || deliveryPaymentOf(order.delivery) !== "at_destination" || order.deliveryCharge.amount !== 0)) ||
    (order.deliveryCharge.amount !== 0 && (order.deliveryCost === null || order.deliveryCharge.amount !== order.deliveryCost.amount)) ||
    (deliveryPaymentOf(order.delivery) === "at_destination" && order.deliveryCharge.amount !== 0)) return failure("INVALID_ORDER", "Invalid order amounts");
  const products = productsOf(order);
  if (!products.success) return failure("INVALID_ORDER", "Invalid order discount");
  const expectedTotal = totalOf(products.data, order.deliveryCharge, order.extraFeeCharge);
  if (!expectedTotal.success || expectedTotal.data.amount !== order.total.amount) return failure("INVALID_ORDER", "Invalid order total");
  let paidAmount: Money = { amount: 0, currency: order.total.currency };
  const ids = new Set<string>();
  for (const payment of order.payments) {
    if (!parsePayment(payment).success || ids.has(payment.id) || payment.orderId !== order.id)
      return failure("INVALID_PAYMENT", "Invalid payment");
    const currency = payment.status === "reported" || payment.status === "rejected" ? payment.currency : payment.amount.currency;
    if (currency !== order.total.currency) return failure("CURRENCY_MISMATCH", "Payment currency differs from order");
    ids.add(payment.id);
    if (payment.status !== "confirmed") continue;
    const sum = add(payment.amount)(paidAmount);
    if (!sum.success || !validMoney(sum.data, false)) return failure("INVALID_PAYMENT", "Payments exceed supported range");
    paidAmount = sum.data;
  }
  const coverage = compare(order.total)(paidAmount);
  if (!coverage.success) return failure("INVALID_ORDER", "Invalid payment comparison");
  const zero: Money = { amount: 0, currency: order.total.currency };
  const difference = coverage.data >= 0 ? subtract(order.total)(paidAmount) : subtract(paidAmount)(order.total);
  if (!difference.success) return failure("INVALID_ORDER", "Invalid balance");
  return ok({ status: coverage.data >= 0 ? "paid" : "pending", paidAmount,
    balanceDue: coverage.data < 0 ? difference.data : zero, overpaidAmount: coverage.data > 0 ? difference.data : zero });
}

function lifecycle(order: OrderAggregate): Result<OrderLifecycle, AggregateValidationError> {
  const summary = paymentSummary(order);
  if (!summary.success) return summary;
  if (!validDate(order.createdAt) || (order.deliveredAt !== null && !validDate(order.deliveredAt)) ||
    (order.completedAt !== null && !validDate(order.completedAt)) ||
    (order.deliveryStatus !== "pending" && order.deliveryStatus !== "shipped" && order.deliveryStatus !== "delivered") ||
    ((order.deliveryStatus === "delivered") !== (order.deliveredAt !== null)) ||
    ((order.deliveryStatus === "shipped" || order.deliveryStatus === "delivered") && !order.stockDeducted) ||
    order.cancelled !== (order.cancelledAt !== null) || (order.cancelledAt !== null && !validDate(order.cancelledAt)) ||
    (order.stockDeducted && (order.stockDeductedAt === null || !validDate(order.stockDeductedAt))) ||
    (order.stockDeductedAt !== null && !validDate(order.stockDeductedAt))) return failure("INVALID_ORDER", "Invalid order state");
  if (order.cancelled) return order.completedAt === null ? ok({ status: "cancelled", completedAt: null }) : failure("INVALID_ORDER", "Cancelled order has completion date");
  if (order.deliveryStatus === "delivered") {
    if (summary.data.status === "paid") return order.completedAt ? ok({ status: "completed", completedAt: order.completedAt }) : failure("INVALID_ORDER", "Covered delivery lacks completion date");
    return order.completedAt === null ? ok({ status: "active", completedAt: null }) : failure("INVALID_ORDER", "Unpaid delivery has completion date");
  }
  return order.completedAt === null ? ok({ status: "active", completedAt: null }) : failure("INVALID_ORDER", "Active order has completion date");
}

type AppendedVariant = Pick<OrderItem, "variantId" | "productName" | "variantAttributes" | "sku" | "unitPrice" | "discounts"> & Readonly<{ quantity?: PositiveInteger; mentionedPrice?: MentionedPrice | null }>;

/** A line left with nothing to say about discounts goes back to having none, so it reads as before. */
function withShare(item: OrderItem, share: Money): OrderItem {
  const current: LineDiscounts | undefined = item.discounts;
  if (!current && share.amount === 0) return item;
  const next: LineDiscounts = { regularUnitPrice: regularUnitPriceOf(item), promotion: current?.promotion ?? null, manual: current?.manual ?? null, orderShare: share };
  if (next.promotion === null && next.manual === null && share.amount === 0 && next.regularUnitPrice.amount === item.unitPrice.amount) {
    const rest: { -readonly [K in keyof OrderItem]: OrderItem[K] } = { ...item };
    delete rest.discounts;
    return rest;
  }
  return { ...item, discounts: next };
}

/**
 * Recalculates the order discount over the lines' subtotals and spreads it among them. It never refuses: a discount that reaches the products
 * is left for the caller to remove or refuse, and the order's invariants and the database reject it otherwise.
 * An order discount that takes off nothing is not stored.
 */
function spreadShares(discounts: OrderDiscounts | undefined, items: readonly [OrderItem, ...OrderItem[]], products: Money) {
  const given = discounts?.order ?? null;
  const amount = given ? orderDiscountAmount(given.value, products) : { amount: 0, currency: products.currency };
  const shares = spreadOrderDiscount(amount, items.map((item) => item.subtotal));
  const next = items.map((item, index) => withShare(item, shares[index]!)) as [OrderItem, ...OrderItem[]];
  if (!given || !discounts) return { items: next, discounts, amount };
  const stored = amount.amount === 0 ? null : { ...given, amount };
  return { items: next, discounts: stored || discounts.freeDelivery ? { ...discounts, order: stored } : undefined, amount };
}

function withItems(order: OrderAggregate, items: readonly OrderItem[]): Result<OrderAggregate, BuildOrderError> {
  // The shares of the order discount are cleared first: an old one can be larger than the line's new subtotal, and they are spread again below.
  const unshared = items.map((item) => withShare(item, { amount: 0, currency: item.unitPrice.currency }));
  const built = buildOrder({ id: order.id, companyId: order.companyId, sellerId: order.sellerId, customer: { kind: "general_public" }, createdAt: order.createdAt, items: unshared });
  if (!built.success) return built;
  const spread = spreadShares(order.discounts, built.data.items, built.data.total);
  const products = subtract(spread.amount)(built.data.total);
  if (!products.success) return failure("INVALID_ORDER", "Invalid order discount");
  const total = totalOf(products.data, order.deliveryCharge, order.extraFeeCharge);
  if (!total.success || !validMoney(total.data, false)) return failure("INVALID_ORDER", "Total exceeds supported range");
  const next: { -readonly [K in keyof OrderAggregate]: OrderAggregate[K] } = { ...order, items: spread.items, itemsTotal: built.data.total, total: total.data };
  if (spread.discounts) next.discounts = spread.discounts;
  else delete next.discounts;
  return ok(next);
}

function appendItems(order: OrderAggregate, variants: readonly AppendedVariant[], newItemId: () => OrderItemId): Result<OrderAggregate, BuildOrderError> {
  const items: OrderItem[] = [...order.items];
  for (const variant of variants) {
    const quantity = variant.quantity ?? (1 as PositiveInteger);
    const index = items.findIndex((item) => item.variantId === variant.variantId);
    if (index >= 0) {
      const current = items[index]!;
      items[index] = { ...current, quantity: (current.quantity + quantity) as PositiveInteger, mentionedPrice: variant.mentionedPrice ?? current.mentionedPrice ?? null };
      continue;
    }
    const { variantId, productName, variantAttributes, sku, unitPrice, discounts } = variant;
    items.push({ id: newItemId(), variantId, productName, variantAttributes, sku, quantity, unitPrice, subtotal: unitPrice, mentionedPrice: variant.mentionedPrice ?? null, stockDeductedQuantity: 0, ...discounts ? { discounts } : {} });
  }
  return withItems(order, items);
}

function itemIndex(order: OrderAggregate, itemId: OrderItemId): Result<number, BuildOrderError> {
  const index = order.items.findIndex((item) => item.id === itemId);
  return index >= 0 ? ok(index) : failure("INVALID_ORDER", "Item is not in the order");
}

/** Removes an item. An order never ends without items, so the only item cannot be removed. */
function removeItem(order: OrderAggregate, itemId: OrderItemId): Result<OrderAggregate, BuildOrderError> {
  const index = itemIndex(order, itemId);
  if (!index.success) return index;
  if (order.items.length === 1) return failure("INVALID_ORDER", "An order needs at least one item");
  return withItems(order, order.items.filter((item) => item.id !== itemId));
}

function setItemQuantity(order: OrderAggregate, itemId: OrderItemId, quantity: number): Result<OrderAggregate, BuildOrderError> {
  const index = itemIndex(order, itemId);
  if (!index.success) return index;
  if (!Number.isSafeInteger(quantity) || quantity < 1) return failure("INVALID_ORDER", "Quantity must be a positive whole number");
  return withItems(order, order.items.map((item) => item.id === itemId ? { ...item, quantity: quantity as PositiveInteger } : item));
}

type ReplacementVariant = Pick<OrderItem, "variantId" | "productName" | "variantAttributes" | "sku" | "unitPrice"> &
  /**
   * `unitPrice` is the current regular price of the variant for the resulting quantity, resolved by the caller. `promotions` are those stored on
   * the lines of this product, when the caller knows them; absent means the ones of the lines involved, the replaced one and the one it joins.
   */
  Readonly<{ promotions?: readonly Promotion[] }>;

const priceOf = (regular: Money, promotions: readonly Promotion[], manual: ManualDiscount | null) =>
  priceLine({ regularUnitPrice: regular, promotions, manual: manual?.value ?? null });

/** What a manual discount takes off one unit at this regular price; nothing when the line has none. */
const takenOff = (regular: Money, manual: ManualDiscount | null) => regular.amount - priceOf(regular, [], manual).unitPrice.amount;

/**
 * A line that gets the discounts of the ones it replaces, priced by the engine. A manual discount that does not apply at this price is not stored,
 * and a line left without discounts loses them when its order recalculates.
 */
function withDiscounts(item: OrderItem, regular: Money, promotions: readonly Promotion[], manual: ManualDiscount | null): OrderItem {
  const priced = priceOf(regular, promotions, manual);
  const applied = priced.applied === "manual" ? manual : null;
  // A promotion that does not apply at this price stays stored: a later price can reach it again.
  return { ...item, unitPrice: priced.unitPrice, discounts: { regularUnitPrice: regular, promotion: priced.promotion ?? promotions[0] ?? null, manual: applied, orderShare: orderShareOf(item) } };
}

/**
 * Replaces the variant of an item, keeping its quantity and position, under a new item row. When the new variant is already in the order, the quantities add up on that item.
 * The mentioned price is kept only when `mentionedPrice` is given; an existing item that absorbs the quantity keeps its own when none is given.
 * The discounts go with it: the best promotion of the product's lines and the replaced line's manual discount, or, when two lines become one,
 * whichever manual discount takes off the most (a tie is the existing line's), for all the units, over the current regular price.
 * Two lines without discounts or promotions join at the existing line's price.
 */
function replaceItemVariant(order: OrderAggregate, itemId: OrderItemId, variant: ReplacementVariant,
  mentionedPrice: MentionedPrice | null, newItemId: () => OrderItemId): Result<OrderAggregate, BuildOrderError> {
  const index = itemIndex(order, itemId);
  if (!index.success) return index;
  const old = order.items[index.data]!;
  const storedOn = (lines: readonly OrderItem[]) => variant.promotions ?? lines.flatMap((line) => line.discounts?.promotion ?? []);
  const existing = order.items.find((item) => item.id !== itemId && item.variantId === variant.variantId);
  if (existing) {
    const added: OrderItem = { ...existing, quantity: (existing.quantity + old.quantity) as PositiveInteger, mentionedPrice: mentionedPrice ?? existing.mentionedPrice ?? null };
    const promotions = storedOn([existing, old]);
    const regular = variant.unitPrice;
    const own = existing.discounts?.manual ?? null;
    const other = old.discounts?.manual ?? null;
    const manual = takenOff(regular, other) > takenOff(regular, own) ? other : own;
    const merged = existing.discounts || old.discounts || promotions.length ? withDiscounts(added, regular, promotions, manual) : added;
    return withItems(order, order.items.filter((item) => item.id !== itemId).map((item) => item.id === existing.id ? merged : item));
  }
  const { variantId, productName, variantAttributes, sku, unitPrice } = variant;
  const replacement: OrderItem = { id: newItemId(), variantId, productName, variantAttributes, sku, quantity: old.quantity, unitPrice, subtotal: unitPrice, mentionedPrice, stockDeductedQuantity: 0 };
  const priced = withDiscounts(replacement, unitPrice, storedOn([old]), old.discounts?.manual ?? null);
  return withItems(order, order.items.map((item) => item.id === itemId ? priced : item));
}

function setItemMentionedPrice(order: OrderAggregate, itemId: OrderItemId, mentionedPrice: MentionedPrice | null): Result<OrderAggregate, BuildOrderError> {
  const index = itemIndex(order, itemId);
  if (!index.success) return index;
  return withItems(order, order.items.map((item) => item.id === itemId ? { ...item, mentionedPrice } : item));
}

/** The agreement a delivery was made under; null when the order has no delivery or the buyer picks it up in store. */
export function deliveryPaymentOf(snapshot: DeliverySnapshot | null): DeliveryPayment | null {
  return snapshot === null || snapshot.method === "store" ? null : snapshot.pricing.deliveryPayment;
}

/** What the business collects for a delivery: the whole cost, or nothing when the buyer pays the courier at destination. */
export function deliveryChargeFor(cost: Money | null, deliveryPayment: DeliveryPayment | null, currency: Currency): Money {
  return cost === null || deliveryPayment === "at_destination" ? { amount: 0, currency } : cost;
}

/** The extra fee of a delivery snapshot; null without delivery and for store pickup. */
export function extraFeeOf(snapshot: DeliverySnapshot | null): DeliveryExtraFee | null {
  return snapshot === null || snapshot.method === "store" ? null : snapshot.pricing.extraFee;
}

/** What the business collects of the extra fee: its amount when prepaid, nothing when absent or paid at destination. */
export function extraFeeChargeFor(extraFee: DeliveryExtraFee | null, currency: Currency): Money {
  return extraFee !== null && extraFee.payment === "prepaid" ? extraFee.amount : { amount: 0, currency };
}

function totalOf(itemsTotal: Money, deliveryCharge: Money, extraFeeCharge: Money) {
  const withDelivery = add(deliveryCharge)(itemsTotal);
  return withDelivery.success ? add(extraFeeCharge)(withDelivery.data) : withDelivery;
}

/**
 * What a quoted rate would charge and total for these products, those after every discount; the same charge and free delivery rules as assigning it.
 * `savings` is what the products and the order discount already save; a rate that gives the delivery adds its price to it.
 */
export function previewOrderTotal(order: Readonly<{ products: Money; savings: Money; kept?: FreeDeliveryTerms | null; offers?: readonly FreeDeliveryTerms[] }>,
  rate: Readonly<{ price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; zoneId?: string | null }>):
  Result<Readonly<{ deliveryCharge: Money; total: Money; freeDelivery: FreeDeliveryTerms | null; savings: Money }>, OrderDomainError> {
  const { currency } = order.products;
  if (rate.price !== null) {
    const validatedCost = validateDeliveryCost(rate.price, currency);
    if (!validatedCost.success) return validatedCost;
  }
  const given = freeDeliveryFor({ offers: order.offers ?? [], kept: order.kept ?? null, products: order.products, zoneId: rate.zoneId ?? null,
    cost: rate.price, payment: rate.deliveryPayment });
  const deliveryCharge = given ? { amount: 0, currency } : deliveryChargeFor(rate.price, rate.deliveryPayment, currency);
  const total = totalOf(order.products, deliveryCharge, extraFeeChargeFor(rate.extraFee, currency));
  if (!total.success || !validMoney(total.data, true)) return failure("INVALID_ORDER", "Total exceeds supported range");
  const saved = Math.round(order.savings.amount * 100) + (given && rate.price ? Math.round(rate.price.amount * 100) : 0);
  return ok({ deliveryCharge, total: total.data, freeDelivery: given, savings: { amount: saved / 100, currency } });
}

/**
 * Gives or takes the free delivery of the order for its products after discounts, its stored zone and its delivery: the one it already has
 * while it is met, otherwise the best of `offers`. It charges the delivery accordingly and recalculates the total.
 */
export function settleFreeDelivery(order: OrderAggregate, offers: readonly FreeDeliveryTerms[]): Result<OrderAggregate, OrderDomainError> {
  const products = productsOf(order);
  if (!products.success) return failure("INVALID_ORDER", "Invalid order discount");
  const payment = deliveryPaymentOf(order.delivery);
  const kept = order.discounts?.freeDelivery ?? null;
  const given = payment === null ? null : freeDeliveryFor({ offers, kept, products: products.data, zoneId: order.deliveryZoneId ?? null,
    cost: order.deliveryCost, payment });
  if (given === null && kept === null) return ok(order);
  const deliveryCharge = given ? { amount: 0, currency: order.total.currency } : deliveryChargeFor(order.deliveryCost, payment, order.total.currency);
  const total = totalOf(products.data, deliveryCharge, order.extraFeeCharge);
  if (!total.success || !validMoney(total.data, false)) return failure("INVALID_ORDER", "Total exceeds supported range");
  const orderDiscount = order.discounts?.order ?? null;
  const next = { ...order, deliveryCharge, total: total.data };
  if (given === null && orderDiscount === null) {
    const rest: { -readonly [K in keyof OrderAggregate]: OrderAggregate[K] } = next;
    delete rest.discounts;
    return ok(rest);
  }
  return ok({ ...next, discounts: { order: orderDiscount, freeDelivery: given } });
}

function setDelivery(order: OrderAggregate, change: SetDeliveryChange): Result<OrderAggregate, OrderDomainError> {
  const allowed = canSetDelivery(order);
  if (!allowed.success) return allowed;
  const { cost, delivery: details, zoneId } = change.resolved;
  if (!delivery.safeParse(details).success) return failure("INVALID_ORDER", "Invalid delivery");
  const payment = deliveryPaymentOf(details);
  if (cost !== null) {
    const validatedCost = validateDeliveryCost(cost, order.total.currency);
    if (!validatedCost.success) return validatedCost;
  } else if (payment !== "at_destination") return failure("INVALID_ORDER", "A delivery without price must be paid at destination");
  const charge = deliveryChargeFor(cost, payment, order.total.currency);
  const extraFeeCharge = extraFeeChargeFor(extraFeeOf(details), order.total.currency);
  if (!validMoney(extraFeeCharge, false) || extraFeeCharge.currency !== order.total.currency) return failure("CURRENCY_MISMATCH", "Extra fee currency differs from order");
  const products = productsOf(order);
  if (!products.success) return failure("INVALID_ORDER", "Invalid order discount");
  const total = totalOf(products.data, charge, extraFeeCharge);
  if (!total.success || !validMoney(total.data, true)) return failure("INVALID_ORDER", "Total exceeds supported range");
  const next: OrderAggregate = { ...order, delivery: details, deliveryCost: cost, deliveryCharge: charge, extraFeeCharge, total: total.data,
    ...zoneId !== undefined ? { deliveryZoneId: zoneId } : {} };
  // The order keeps the free delivery it has while the new delivery still meets it.
  return settleFreeDelivery(next, []);
}

function canSetDelivery(order: OrderAggregate): Result<null, OrderDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  if (state.data.status === "cancelled") return failure("ORDER_CANCELLED", "Order is cancelled");
  return order.deliveryStatus === "pending" ? ok(null) : failure("DELIVERY_LOCKED", "Delivery has progressed");
}

function registerPayment(order: OrderAggregate, payment: ConfirmedPayment): Result<OrderAggregate, OrderDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  if (state.data.status === "cancelled") return failure("ORDER_CANCELLED", "Order is cancelled");
  if (!parsePayment(payment).success || payment.orderId !== order.id) return failure("INVALID_PAYMENT", "Invalid payment");
  if (payment.amount.currency !== order.total.currency) return failure("CURRENCY_MISMATCH", "Payment currency differs from order");
  const existing = order.payments.find((candidate) => candidate.id === payment.id);
  if (existing?.status === "confirmed") return existing.amount.amount === payment.amount.amount && existing.amount.currency === payment.amount.currency &&
    existing.method === payment.method && existing.data.evidence.kind === payment.data.evidence.kind
    ? ok(order) : failure("PAYMENT_CONFLICT", "Payment ID has different data");
  if (existing?.status === "voided") return failure("INVALID_TRANSITION", "Voided payment cannot be confirmed");
  if (existing?.status === "rejected") return failure("PAYMENT_CONFLICT", "Rejected payment cannot be confirmed");
  if (existing && (payment.data.evidence.kind !== "buyer_report" || payment.data.evidence.report.receiptImageId !== existing.data.receiptImageId))
    return failure("PAYMENT_CONFLICT", "Payment report differs");
  const before = paymentSummary(order);
  if (!before.success) return before;
  const exceeds = compare(before.data.balanceDue)(payment.amount);
  if (!exceeds.success) return failure("INVALID_PAYMENT", "Invalid payment comparison");
  if (exceeds.data > 0) return err({ code: "PAYMENT_EXCEEDS_BALANCE", message: "Payment exceeds the pending balance", balanceDue: before.data.balanceDue });
  const next = { ...order, payments: existing ? order.payments.map((item) => item.id === payment.id ? payment : item) : [...order.payments, payment] };
  const summary = paymentSummary(next);
  if (!summary.success) return summary;
  return ok(order.deliveryStatus === "delivered" && summary.data.status === "paid" ? { ...next, completedAt: order.completedAt ?? payment.data.confirmedAt } : next);
}

function addReportedPayment(order: OrderAggregate, payment: ReportedPayment): Result<OrderAggregate, OrderDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  if (state.data.status === "cancelled") return failure("ORDER_CANCELLED", "Order is cancelled");
  if (!parsePayment(payment).success || payment.orderId !== order.id) return failure("INVALID_PAYMENT", "Invalid report");
  if (payment.currency !== order.total.currency) return failure("CURRENCY_MISMATCH", "Report currency differs from order");
  if (order.payments.some((item) => item.id === payment.id)) return failure("PAYMENT_CONFLICT", "Payment ID already exists");
  return ok({ ...order, payments: [...order.payments, payment] });
}

function voidConfirmedPayment(order: OrderAggregate, paymentId: string, actor: UserId, at: Date): Result<OrderAggregate, OrderDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  const existing = order.payments.find((item) => item.id === paymentId);
  if (!existing || existing.status === "reported" || existing.status === "rejected")
    return failure("INVALID_TRANSITION", "Payment cannot be voided");
  if (existing.status === "voided") return ok(order);
  const payment = voidPayment(existing, actor, at);
  if (!payment.success) return failure("INVALID_PAYMENT", payment.error.message);
  const next = { ...order, payments: order.payments.map((item) => item.id === paymentId ? payment.data : item) };
  const summary = paymentSummary(next);
  if (!summary.success) return summary;
  return ok({ ...next, completedAt: summary.data.status === "paid" ? order.completedAt : null });
}

function rejectReportedPayment(order: OrderAggregate, paymentId: string, rejection: Rejection): Result<Readonly<{ order: OrderAggregate; applied: boolean }>, OrderDomainError> {
  const existing = order.payments.find((item) => item.id === paymentId);
  if (existing?.status === "rejected") return ok({ order, applied: false });
  const state = lifecycle(order);
  if (!state.success) return state;
  if (state.data.status === "cancelled") return failure("ORDER_CANCELLED", "Order is cancelled");
  if (!existing) return failure("PAYMENT_CONFLICT", "Payment is not available");
  const payment = rejectPayment(existing, rejection);
  if (!payment.success) return failure(payment.error.code === "PAYMENT_CONFLICT" ? "PAYMENT_CONFLICT" : "INVALID_PAYMENT", payment.error.message);
  const next = { ...order, payments: order.payments.map((item) => item.id === paymentId ? payment.data : item) };
  const summary = paymentSummary(next);
  return summary.success ? ok({ order: next, applied: true }) : summary;
}

function buyerReportedAt(payment: Payment): Date | null {
  if (payment.status === "reported") return payment.data.reportedAt;
  if (payment.status === "rejected") return payment.data.report.reportedAt;
  return payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.reportedAt : null;
}

function rejectionAwaitingNewReport(order: OrderAggregate): RejectedPayment | null {
  if (order.payments.some((item) => item.status === "reported")) return null;
  let latest: Payment | null = null;
  let latestAt = 0;
  for (const item of order.payments) {
    const reportedAt = buyerReportedAt(item)?.getTime();
    if (reportedAt !== undefined && (latest === null || reportedAt > latestAt)) { latest = item; latestAt = reportedAt; }
  }
  return latest?.status === "rejected" ? latest : null;
}

function planStockDeduction(order: OrderAggregate, requestedIfPartial: boolean, now: Date): Result<StockDeductionPlan, OrderDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  if (state.data.status === "cancelled") return failure("ORDER_CANCELLED", "Order is cancelled");
  if (!validDate(now)) return failure("INVALID_TRANSITION", "Invalid stock deduction date");
  if (order.stockDeducted) return ok({ kind: "none", reason: "already_deducted", nextOrder: order });
  const summary = paymentSummary(order);
  if (!summary.success) return summary;
  if (summary.data.paidAmount.amount === 0 || (summary.data.status === "pending" && !requestedIfPartial))
    return ok({ kind: "none", reason: "not_requested", nextOrder: order });
  return ok({ kind: "deduct", nextOrder: { ...order, stockDeducted: true, stockDeductedAt: new Date(now) } });
}

function requireFulfillment(order: OrderAggregate): Result<null, OrderDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  if (state.data.status === "cancelled") return failure("ORDER_CANCELLED", "Order is cancelled");
  const summary = paymentSummary(order);
  if (!summary.success) return summary;
  if (summary.data.paidAmount.amount === 0) return failure("PAYMENT_REQUIRED", "Order has no confirmed payment");
  if (!order.stockDeducted) return failure("STOCK_NOT_DEDUCTED", "Order stock is not deducted");
  return ok(null);
}

/** Shipping and delivering need a confirmed payment, partial or full, and deducted stock; the caller deducts stock first. */
function registerShipment(order: OrderAggregate, shippedAt: Date): Result<OrderAggregate, OrderDomainError> {
  const allowed = requireFulfillment(order);
  if (!allowed.success) return allowed;
  if (!validDate(shippedAt)) return failure("INVALID_TRANSITION", "Invalid shipment date");
  return order.deliveryStatus === "pending" ? ok({ ...order, deliveryStatus: "shipped", shippedAt: new Date(shippedAt) }) : failure("INVALID_TRANSITION", "Delivery is not pending");
}

function scheduleDispatch(order: OrderAggregate, scheduledDispatchDate: DispatchDate | null): Result<OrderAggregate, OrderDomainError> {
  if (order.cancelled) return failure("ORDER_CANCELLED", "Order is cancelled");
  if (order.deliveryStatus !== "pending") return failure("INVALID_TRANSITION", "Dispatch can only be scheduled while pending");
  return ok({ ...order, scheduledDispatchDate });
}

function registerDelivery(order: OrderAggregate, completedAt: Date): Result<OrderAggregate, OrderDomainError> {
  const allowed = requireFulfillment(order);
  if (!allowed.success) return allowed;
  if (!validDate(completedAt)) return failure("INVALID_TRANSITION", "Invalid completion date");
  const summary = paymentSummary(order);
  if (!summary.success) return summary;
  return order.deliveryStatus === "pending" || order.deliveryStatus === "shipped"
    ? ok({ ...order, deliveryStatus: "delivered", deliveredAt: new Date(completedAt), completedAt: summary.data.status === "paid" ? new Date(completedAt) : null })
    : failure("INVALID_TRANSITION", "Delivery is already completed");
}

export function orderForSaleDocumentOf(order: OrderAggregate): Result<OrderForSaleDocument, AggregateValidationError> {
  const { id, number, cancelled, items, delivery, deliveryCharge, extraFeeCharge, total, taxSubmissionLock } = order;
  return ok({ id, number, cancelled, items, delivery, deliveryCharge, extraFeeCharge, total, taxSubmissionLock });
}

function cancel(order: OrderAggregate, now: Date): Result<CancellationPlan, CancellationDomainError> {
  const state = lifecycle(order);
  if (!state.success) return state;
  if (order.deliveryStatus !== "pending") return failure("INVALID_TRANSITION", "Dispatched order cannot be cancelled here");
  if (order.deliveredAt !== null || order.completedAt !== null) return failure("INVALID_ORDER", "Invalid cancellation dates");
  if (!validDate(now)) return failure("INVALID_TRANSITION", "Invalid cancellation date");
  return ok({ nextOrder: { ...order, cancelled: true, cancelledAt: order.cancelledAt ?? new Date(now), deliveryStatus: "pending", deliveredAt: null, completedAt: null },
    emitOrderCancelled: !order.cancelled });
}

export const orderStateMachine = { settleFreeDelivery, appendItems, removeItem, setItemQuantity, replaceItemVariant, setItemMentionedPrice, setDelivery, canSetDelivery, registerPayment, addReportedPayment, voidConfirmedPayment, rejectReportedPayment, rejectionAwaitingNewReport, planStockDeduction, registerShipment, scheduleDispatch,
  registerDelivery, cancel, getPaymentSummary: paymentSummary, getLifecycle: lifecycle } as const;
