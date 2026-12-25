import type { CustomerDocumentJson } from "@shared/contracts/customers";
import type { OfferedDispatchContract } from "@shared/contracts/delivery-dispatch";
import type { QuotationResponse } from "@shared/contracts/quotations";
import { clearsDispatchDay, type TransitDays } from "@shared/dispatch-days";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderBilling } from "@shared/orders-billing";
import { completeOrderSchema, newOrderCustomerSchema, ratedDeliverySelectionSchema, type CompleteOrderRequest, type OrderAggregateResponse } from "@shared/contracts/orders";
import { freeDeliveryFor, orderDiscountAmount, priceLine, type DiscountValue, type FreeDeliveryTerms, type PricedLine, type Promotion } from "@shared/discounts";
import { err, ok } from "@shared/functional";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";
import { add, multiply, subtract, type Currency, type Money, type MoneyError } from "@shared/money";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { checkPaymentAmount, type PaymentAmountProblem } from "@shared/orders-payment";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import { choiceRequestFields } from "@core/src/features/orders/presentation/payment-methods-state";
import type { OrderPart } from "@core/src/features/orders/domain/order-edit";
import { editOrderRequestSchema, type EditOrderRequest, type EditOrderResult } from "@core/src/features/orders/presentation/order-edit-schemas";

/**
 * Pure model of the order view: the seller's draft, the saved state it was loaded from (pinned per part), and the rules
 * that derive from them. Advisory only: core is the authority on locks, conflicts, prices and totals.
 */

type Order = OrderAggregateResponse;
type Revisions = EditOrderResult["revisions"];
type LineCatalog = EditOrderResult["lineCatalog"];
type Delivery = NonNullable<Order["delivery"]>;

export type DeliveryTab = "none" | "home" | "agency" | "store";
export type DocumentType = "absent" | "national_id" | "passport" | "foreign_id";

/** A discount a person gave, as the screen holds it. `givenBy` is a name; `null` is the person who is typing, who is the one saving. */
export type DraftDiscount = Readonly<{ value: DiscountValue; reason: string | null; givenBy: string | null }>;

/** One line of the products card. A saved line keeps its saved price; a line from the picker carries the catalog price. */
export type DraftLine = Readonly<{
  variantId: string; productName: string; attributes: Readonly<Record<string, string>>; sku: string | null; unitPrice: Money;
  /** What the seller typed: the quantity is only valid once it parses as a whole number from 1 to the maximum. */
  quantityText: string;
  /** Stock shown for the line; `null` when unknown or when the variant is no longer sold. */
  stock: number | null;
  /** False when the line catalog says the variant is no longer sold. */
  sellable: boolean;
  /** A saved line's price before discounts; absent when it is `unitPrice`. A picked line's `unitPrice` is already the regular one. */
  regularPrice?: Money;
  /** The promotions that reach the line: the one a saved line stored, or the active ones of a picked product. */
  promotions?: readonly Promotion[];
  /** The discount given by hand. */
  discount?: DraftDiscount | null;
}>;
/** The customer of the sale: none, one picked from the search, a Nuevo cliente typed in the form, or a saved order's buyer copy before any change. */
export type CustomerDraft =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "picked"; customerId: string; name: string; phone: string; document: CustomerDocumentJson | null; lastBilling: OrderBilling | null }>
  | Readonly<{ kind: "new"; name: string; phone: string; document: CustomerDocumentJson | null }>
  | Readonly<{ kind: "copy"; name: string; phone: string }>;
export const noCustomer: CustomerDraft = { kind: "none" };
/** The name and phone the draft carries: the order's copy and the recipient's mirror. A draft without customer has none. */
export const customerFields = (customer: CustomerDraft): Readonly<{ name: string; phone: string }> => customer.kind === "none" ? { name: "", phone: "" } : { name: customer.name, phone: customer.phone };
/** The extra fee of a delivery as it is shown: its name, amount and who collects it. */
export type OrderExtraFee = Readonly<{ name: string; amount: Money; payment: "prepaid" | "at_destination" }>;
export type DeliveryFields = Readonly<{
  districtCode: string | null; rateId: string; agencyId: string;
  /** The chosen delivery option of a home or agency delivery, which outlives the quotation its rate came from; empty is none. */
  optionId: string;
  /** The courier of that option by agency: with another courier it is not the saved option. */
  courierId?: string | null;
  /** The name and place of the agency chosen from a quotation, for the summary before saving. */
  agencyLabel?: Readonly<{ agencyId: string; name: string; address: string; district: string }>;
  /** Price of the chosen rate, set by the delivery card once the quotation arrives; `null` is a chosen rate without a price, `undefined` is no rate chosen. A store pickup costs nothing and needs none. */
  ratePrice?: Money | null;
  /** Set with `ratePrice`: the chosen rate is paid at destination, so the order is not charged its price. */
  rateAtDestination?: boolean;
  /** Set with `ratePrice`: the extra fee of the chosen rate, if any. */
  rateExtraFee?: OrderExtraFee | null;
  /** Set with `ratePrice`: the zone of the chosen rate and the free deliveries active when it was quoted. */
  rateZoneId?: string;
  freeDeliveries?: readonly FreeDeliveryTerms[];
  name: string; phone: string; documentType: DocumentType; document: string; address: string; instructions: string;
}>;
export type DeliveryDraft = Readonly<{
  tab: DeliveryTab; fields: DeliveryFields; sameAsCustomer: boolean;
  /** The dispatch day, which an order can have even without a delivery. */
  day: DispatchDate | null;
  /** The day the seller set with the day field (`null` is **Sin día**); absent until then. Not part of what is saved. */
  pickedDay?: DispatchDate | null;
  /** The option the day belongs to while a refused save left none chosen. */
  dayOption?: string;
  /** What the chosen option offers today: `null` when it has no dispatch days, absent while that is unknown. Not part of what is saved. */
  offered?: OfferedDispatchContract | null;
}>;
export type PaymentRow = Readonly<{ paymentId: string; amount: string; deductStockIfPartial: boolean }>
  & ({ paymentMethodId: string; method?: undefined; walletProvider?: undefined }
    | { paymentMethodId?: undefined; method: "digital_wallet" | "bank_transfer"; walletProvider?: WalletProvider });

/** What the seller is editing, for a new sale or a saved order. Payments and `deliverImmediately` only matter on a new sale. */
export type OrderViewDraft = Readonly<{
  orderId: string; currency: Currency; items: readonly DraftLine[]; customer: CustomerDraft; delivery: DeliveryDraft;
  payments: readonly PaymentRow[]; deliverImmediately: boolean;
  /** The discount on the whole order; part of the products. */
  orderDiscount?: DraftDiscount | null;
}>;

type Parts = Readonly<{ items: readonly DraftLine[]; orderDiscount?: DraftDiscount | null; customer: CustomerDraft; delivery: DeliveryDraft }>;
type PartBase<T> = Readonly<{ saved: T; revision: string }>;
/** The saved state and revision each part was loaded with. It moves only as §6.4 of the design says. */
export type ViewBase = Readonly<{ items: PartBase<readonly DraftLine[]> & Readonly<{ orderDiscount?: DraftDiscount | null }>; customer: PartBase<CustomerDraft>; delivery: PartBase<DeliveryDraft> }>;
export type LoadedOrder = Readonly<{ order: Order; revisions: Revisions; lineCatalog: LineCatalog }>;
export type OrderViewState = Readonly<{
  draft: OrderViewDraft; base: ViewBase | null; loaded: LoadedOrder | null;
  /** Grows when a refused save leaves the delivery rate stale: the place fields quote again, so the next save sends a fresh rate. */
  quoteEpoch?: number;
  /** Sale price and tiers of the variants on screen, by variant: read when editing starts for the saved lines and from the picker for the added ones. A variant without an entry keeps its price. */
  pricing?: Readonly<Record<string, VariantPricing>>;
}>;
export type DraftSource =
  | Readonly<{ kind: "new"; orderId: string; currency: Currency }>
  | (Readonly<{ kind: "saved" }> & LoadedOrder);

export type RequestError = Readonly<{ code: "INVALID_DRAFT" | "NO_CHANGES"; message: string }>;

const parts = ["items", "customer", "delivery"] as const satisfies readonly OrderPart[];
const invalid = (message: string) => err({ code: "INVALID_DRAFT", message } as const);

// ---------------------------------------------------------------------------------------------------------------------
// Saved state to draft

const blankFields = (customer: CustomerDraft): DeliveryFields => ({ districtCode: null, rateId: "", agencyId: "", optionId: "", courierId: null, ratePrice: undefined,
  ...customerFields(customer), documentType: "absent", document: "", address: "", instructions: "" });

const digits = (phone: string) => phone.replace(/\D/g, "");
const customerOf = (order: Order): CustomerDraft => order.buyer ? { kind: "copy", name: order.buyer.name ?? "", phone: order.buyer.phone ?? "" } : noCustomer;
const deliveryLocked = (order: Order) => order.cancelled || order.deliveryStatus !== "pending";

const draftDiscountOf = (manual: Readonly<{ value: DiscountValue; reason: string | null; givenBy: Readonly<{ name: string }> }>): DraftDiscount =>
  ({ value: manual.value, reason: manual.reason, givenBy: manual.givenBy.name });

function linesOf(order: Order, lineCatalog: LineCatalog): readonly DraftLine[] {
  return order.items.map((item) => {
    const entry = lineCatalog === null ? undefined : lineCatalog[item.variantId];
    const stored = order.discounts?.lines.find((line) => line.itemId === item.id);
    return { variantId: item.variantId, productName: item.productName, attributes: item.variantAttributes, sku: item.sku, unitPrice: item.unitPrice,
      quantityText: String(item.quantity), stock: entry?.stock ?? null, sellable: lineCatalog === null || entry !== undefined,
      ...stored ? { regularPrice: stored.regularUnitPrice, promotions: stored.promotion ? [stored.promotion] : [], discount: stored.manual ? draftDiscountOf(stored.manual) : null } : {} };
  });
}

function deliveryFieldsOf(delivery: Delivery): DeliveryFields {
  const identity = delivery.recipient.identity;
  const common = { ratePrice: undefined, name: delivery.recipient.name, phone: delivery.recipient.phone,
    documentType: identity.kind === "document" ? identity.documentType : "absent" as const, document: identity.kind === "document" ? identity.document : "" };
  if (delivery.method === "home") return { ...common, districtCode: delivery.destination.districtCode, rateId: delivery.pricing.rateId, agencyId: "",
    optionId: delivery.pricing.optionId, courierId: null, address: delivery.destination.address, instructions: delivery.destination.instructions ?? "" };
  if (delivery.method === "agency") return { ...common, districtCode: delivery.destination.districtCode, rateId: delivery.pricing.rateId, agencyId: delivery.agency.id, optionId: delivery.pricing.optionId, courierId: delivery.courier.id, address: "", instructions: "" };
  return { ...common, districtCode: null, rateId: "", agencyId: "", optionId: "", courierId: null, address: "", instructions: "" };
}

function deliveryOf(order: Order, customer: CustomerDraft): DeliveryDraft {
  const mirrors = !deliveryLocked(order);
  const day = (order.scheduledDispatchDate ?? null) as DispatchDate | null;
  if (!order.delivery) return { tab: "none", fields: blankFields(customer), sameAsCustomer: mirrors, day };
  const fields = deliveryFieldsOf(order.delivery);
  const copy = customerFields(customer);
  const sameAsCustomer = mirrors && fields.name === copy.name && digits(fields.phone) === digits(copy.phone);
  return { tab: order.delivery.method, fields, sameAsCustomer, day };
}

function partsOf({ order, lineCatalog }: Pick<LoadedOrder, "order" | "lineCatalog">): Parts {
  const customer = customerOf(order);
  const discount = order.discounts?.order;
  return { items: linesOf(order, lineCatalog), orderDiscount: discount ? draftDiscountOf(discount) : null, customer, delivery: deliveryOf(order, customer) };
}

const baseOf = (saved: Parts, revisions: Revisions): ViewBase => ({ items: { saved: saved.items, orderDiscount: saved.orderDiscount, revision: revisions.items },
  customer: { saved: saved.customer, revision: revisions.customer }, delivery: { saved: saved.delivery, revision: revisions.delivery } });

export function initialDraft(source: DraftSource): OrderViewState {
  if (source.kind === "new") {
    const customer = noCustomer;
    return { loaded: null, base: null, draft: { orderId: source.orderId, currency: source.currency, items: [], customer,
      delivery: { tab: "none", fields: blankFields(customer), sameAsCustomer: true, day: null }, payments: [], deliverImmediately: false } };
  }
  const saved = partsOf(source);
  return { loaded: { order: source.order, revisions: source.revisions, lineCatalog: source.lineCatalog }, base: baseOf(saved, source.revisions),
    draft: { orderId: source.order.id, currency: source.order.total.currency, payments: [], deliverImmediately: false, ...saved } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Unsaved changes

/** A new sale with nothing typed or chosen: **Descartar** is disabled and leaving needs no confirmation. A saved order is never empty. */
export function isEmptyDraft(state: OrderViewState): boolean {
  const { draft } = state;
  return state.base === null && draft.items.length === 0 && draft.payments.length === 0 && !draft.deliverImmediately
    && draft.customer.kind === "none" && draft.delivery.tab === "none" && draft.delivery.fields.districtCode === null;
}

const quantityOf = (line: DraftLine): number | null => {
  const text = line.quantityText.trim();
  if (!/^\d+$/.test(text)) return null;
  const quantity = Number(text);
  return quantity >= 1 && quantity <= maxOrderLineQuantity ? quantity : null;
};
const identityKey = (fields: DeliveryFields) => fields.documentType === "absent" ? "absent" : `${fields.documentType}:${fields.document.trim()}`;

/** What makes two customer drafts the same: the kind, the picked id and the copy. A copy with both fields empty is no customer. */
function customerKey(customer: CustomerDraft): string {
  const { name, phone } = customerFields(customer);
  const copy = [name.trim(), phone.trim()];
  if (customer.kind === "none" || (customer.kind === "copy" && copy[0] === "" && copy[1] === "")) return JSON.stringify(["none"]);
  return JSON.stringify([customer.kind, ...customer.kind === "picked" ? [customer.customerId] : [], ...customer.kind === "new" ? [customer.document] : [], ...copy]);
}

/** What makes two discounts the same: the value and the reason, whoever gave it. */
const discountKey = (discount: DraftDiscount | null | undefined): string => !discount ? ""
  : JSON.stringify([discount.value.kind, discount.value.kind === "percent" ? discount.value.percent : discount.value.amount.amount, discount.reason]);

/** The delivery without its day: what a delivery replacement or correction is made of. */
function placeKey({ tab, fields }: DeliveryDraft): string {
  if (tab === "none") return JSON.stringify([tab, fields.districtCode]);
  const recipient = [fields.name.trim(), fields.phone.trim(), identityKey(fields)];
  if (tab === "store") return JSON.stringify([tab, recipient]);
  const place = [fields.districtCode, fields.rateId];
  return JSON.stringify(tab === "home" ? [tab, recipient, place, fields.address.trim(), fields.instructions.trim()] : [tab, recipient, place, fields.agencyId]);
}

/** Canonical content of a part, so that equal content means no unsaved change whatever the order of the lines or the typed leading zeros. */
function keyOf(part: OrderPart, value: Parts): string {
  if (part === "items") return JSON.stringify([value.items.map((line) => [line.variantId, /^\d+$/.test(line.quantityText.trim()) ? Number(line.quantityText) : line.quantityText, discountKey(line.discount)]).sort(),
    discountKey(value.orderDiscount)]);
  if (part === "customer") return customerKey(value.customer);
  return JSON.stringify([placeKey(value.delivery), value.delivery.day]);
}

const partsOfState = (state: OrderViewState): Parts => state.draft;
const savedParts = (base: ViewBase): Parts => ({ items: base.items.saved, orderDiscount: base.items.orderDiscount, customer: base.customer.saved, delivery: base.delivery.saved });
const isEdited = (part: OrderPart, draft: Parts, base: ViewBase) => keyOf(part, draft) !== keyOf(part, savedParts(base));

/** Parts whose draft differs from the saved state, in screen order. A new sale has no saved state, so none. */
export function unsavedParts(state: OrderViewState): readonly OrderPart[] {
  const base = state.base;
  return base === null ? [] : parts.filter((part) => isEdited(part, partsOfState(state), base));
}

// ---------------------------------------------------------------------------------------------------------------------
// Customer

/** While «Igual que el cliente» is checked, the recipient mirrors the customer. A locked delivery never mirrors, whatever the box says. */
export function setCustomer(state: OrderViewState, customer: CustomerDraft): OrderViewState {
  const { delivery } = state.draft;
  const next = delivery.sameAsCustomer && screenLocks(state).delivery === null ? { ...delivery, fields: { ...delivery.fields, ...customerFields(customer) } } : delivery;
  return { ...state, draft: { ...state.draft, customer, delivery: next } };
}

/** A saved order the buyer confirmed keeps a customer: the seller can change it but not leave it empty. */
export function customerRequired(state: OrderViewState): boolean {
  return state.loaded?.order.checkoutConfirmedAt != null;
}

/** «Quitar cliente»: the draft returns to no customer, and the recipient keeps the last values it mirrored. It does nothing when the customer is required. */
export function clearCustomer(state: OrderViewState): OrderViewState {
  if (customerRequired(state)) return state;
  const { delivery } = state.draft;
  return { ...state, draft: { ...state.draft, customer: noCustomer, delivery: { ...delivery, sameAsCustomer: false } } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Locks and line warnings

/** A live boleta or factura locks nothing: changing the order is the business's decision. */
export type ProductsLock = "cancelled" | "delivered" | "shipped";
export type ScreenLocks = Readonly<{ products: ProductsLock | null; customer: "cancelled" | null; delivery: "cancelled" | "delivered" | "shipped" | null }>;

/** What the screen disables; core enforces cancelled and delivery not pending too. */
export function screenLocks(state: OrderViewState): ScreenLocks {
  const order = state.loaded?.order;
  if (!order) return { products: null, customer: null, delivery: null };
  if (order.cancelled) return { products: "cancelled", customer: "cancelled", delivery: "cancelled" };
  const delivery = order.deliveryStatus === "pending" ? null : order.deliveryStatus;
  return { products: delivery, customer: null, delivery };
}

/** The stock warning applies when the quantity exceeds a known stock; the note applies when raising a line the catalog no longer sells. */
export function lineWarnings(state: OrderViewState, line: DraftLine): Readonly<{ availableStock: number | null; noLongerSold: boolean }> {
  const quantity = quantityOf(line);
  const availableStock = line.stock !== null && quantity !== null && quantity > line.stock ? line.stock : null;
  const savedLine = state.base?.items.saved.find((candidate) => candidate.variantId === line.variantId);
  const savedQuantity = savedLine ? quantityOf(savedLine) ?? 0 : 0;
  return { availableStock, noLongerSold: !line.sellable && savedLine !== undefined && quantity !== null && quantity > savedQuantity };
}

// ---------------------------------------------------------------------------------------------------------------------
// Delivery option and dispatch day

export type QuotedRate = QuotationResponse["rates"][number];
export type OfferedRates = Readonly<{ freeDeliveries?: readonly FreeDeliveryTerms[] }>;

const savedDayOf = (state: OrderViewState): DispatchDate | null => (state.loaded?.order.scheduledDispatchDate ?? null) as DispatchDate | null;
/** The saved delivery as a draft, when there is one. */
const savedDelivery = (state: OrderViewState): DeliveryDraft | null => state.base !== null && state.base.delivery.saved.tab !== "none" ? state.base.delivery.saved : null;

/** The courier of an agency option; a home option has none. */
export const courierOf = (rate: QuotedRate): string | null => rate.method === "agency" ? rate.agencies[0]!.courier.id : null;

/** An option is the saved one when its id is and, by agency, so is its courier: a changed courier is another option. */
const isSavedChoice = (saved: DeliveryDraft, optionId: string, courierId: string | null): boolean =>
  saved.tab !== "store" && saved.fields.optionId === optionId && (saved.tab !== "agency" || saved.fields.courierId === courierId);

/** The saved option at its district: choosing it again brings back what was agreed. */
export function isSavedOption(state: OrderViewState, optionId: string, courierId: string | null): boolean {
  const saved = savedDelivery(state);
  return saved !== null && isSavedChoice(saved, optionId, courierId) && saved.fields.districtCode === state.draft.delivery.fields.districtCode;
}

const optionKey = ({ dayOption, tab, fields }: DeliveryDraft) => dayOption ?? (tab === "store" ? "store" : fields.optionId);

/**
 * The day of the delivery once `option` is chosen. With the same option it never changes by itself. Another one takes the first day it ships among
 * the one the seller picked, the saved one and the current one, and otherwise its first day. An option without days drops a day that had an
 * arrival date and keeps one the seller noted by hand.
 */
function dayFor(state: OrderViewState, option: string, offered: OfferedDispatchContract | null): DispatchDate | null {
  const { delivery } = state.draft;
  if (option === optionKey(delivery)) return delivery.day;
  const saved = savedDayOf(state);
  if (offered) {
    const days = offered.days as unknown as readonly DispatchDate[];
    return [delivery.pickedDay, saved, delivery.day].find((day): day is DispatchDate => !!day && days.includes(day)) ?? days[0]!;
  }
  const order = state.loaded?.order;
  return order && clearsDispatchDay({ scheduledDispatchDate: saved, deliveryTransitDays: order.deliveryTransitDays }, null) ? null : saved;
}

/** The place the saved delivery has, keeping the recipient, document and address the seller typed. */
function savedPlace(state: OrderViewState, saved: DeliveryDraft, offered: DeliveryDraft["offered"]): DeliveryDraft {
  const { delivery } = state.draft;
  const { districtCode, rateId, agencyId, optionId, courierId } = saved.fields;
  const fields = { ...delivery.fields, ...saved.tab === "store" ? { rateId: "", agencyId: "", optionId: "", courierId: null } : { districtCode, rateId, agencyId, optionId, courierId },
    ratePrice: undefined, ...saved.tab === "home" && delivery.fields.address.trim() === "" ? { address: saved.fields.address, instructions: saved.fields.instructions } : {} };
  return { ...delivery, tab: saved.tab, fields, day: savedDayOf(state), pickedDay: undefined, dayOption: undefined, offered };
}

/** Back to the saved delivery by its agency or district: the day the seller picked stays. */
function returnToSaved(state: OrderViewState, saved: DeliveryDraft): DeliveryDraft {
  const { pickedDay, offered } = state.draft.delivery;
  return { ...savedPlace(state, saved, offered), pickedDay, day: pickedDay === undefined ? savedDayOf(state) : pickedDay };
}

/** The quoted agency's name and place, so the summary names it before the order is saved. */
const agencyLabelOf = (rate: QuotedRate, agencyId: string): DeliveryFields["agencyLabel"] => {
  const agency = rate.method === "agency" ? rate.agencies.find((item) => item.id === agencyId) : undefined;
  return agency && { agencyId, name: `${agency.courier.name} · ${agency.name}`, address: agency.address, district: agency.location.district };
};

const ratedFields = (delivery: DeliveryDraft, rate: QuotedRate, quotation: OfferedRates): DeliveryFields => {
  const agencies = rate.method === "agency" ? rate.agencies : [];
  const kept = agencies.some((agency) => agency.id === delivery.fields.agencyId) ? delivery.fields.agencyId : agencies.length === 1 ? agencies[0]!.id : "";
  return { ...delivery.fields, optionId: rate.optionId, courierId: courierOf(rate), rateId: rate.id, agencyId: kept, agencyLabel: agencyLabelOf(rate, kept), ratePrice: rate.price,
    rateAtDestination: rate.deliveryPayment === "at_destination", rateExtraFee: rate.extraFee, rateZoneId: rate.zoneId, freeDeliveries: quotation.freeDeliveries };
};

/** The seller picks a quoted option. The district, recipient, document and address stay. */
export function chooseRate(state: OrderViewState, rate: QuotedRate, quotation: OfferedRates): DeliveryDraft {
  const { delivery } = state.draft;
  const offered = rate.dispatch ?? null;
  return { ...delivery, tab: rate.method, fields: ratedFields(delivery, rate, quotation), day: dayFor(state, rate.optionId, offered), dayOption: undefined, offered };
}

/** The seller picks store pickup, which needs no district. */
export function chooseStore(state: OrderViewState): DeliveryDraft {
  const { delivery } = state.draft;
  const saved = savedDelivery(state);
  if (saved?.tab === "store") return savedPlace(state, saved, null);
  const fields = { ...delivery.fields, optionId: "", courierId: null, rateId: "", agencyId: "", ratePrice: undefined };
  return { ...delivery, tab: "store", fields, day: dayFor(state, "store", null), dayOption: undefined, offered: null };
}

/** The seller picks the saved option again, listed at its district. */
export function chooseSaved(state: OrderViewState, offered: DeliveryDraft["offered"]): DeliveryDraft {
  const saved = savedDelivery(state);
  return saved ? savedPlace(state, saved, offered) : state.draft.delivery;
}

/** The saved agency of the saved option is the agreed delivery; any other one is priced with today's quoted rate. */
export function chooseAgency(state: OrderViewState, agencyId: string, rate: QuotedRate | undefined, quotation: OfferedRates): DeliveryDraft {
  const { delivery } = state.draft;
  const saved = savedDelivery(state);
  if (saved && isSavedOption(state, delivery.fields.optionId, delivery.fields.courierId ?? null) && saved.fields.agencyId === agencyId) return returnToSaved(state, saved);
  if (!rate) return delivery;
  return { ...delivery, fields: { ...ratedFields(delivery, rate, quotation), agencyId, agencyLabel: agencyLabelOf(rate, agencyId) }, offered: rate.dispatch ?? null,
    day: dayFor(state, rate.optionId, rate.dispatch ?? null), dayOption: undefined };
}

/** A new district lists its options again: the chosen one is kept and priced again once its quotation arrives. `null` is no district yet. */
export function chooseDistrict(state: OrderViewState, districtCode: string | null): DeliveryDraft {
  const { delivery } = state.draft;
  const saved = savedDelivery(state);
  if (saved && saved.fields.districtCode === districtCode && isSavedChoice(saved, delivery.fields.optionId, delivery.fields.courierId ?? null)) return returnToSaved(state, saved);
  // A pickup does not depend on the district, so what it does to the day stays announced.
  return { ...delivery, fields: { ...delivery.fields, districtCode, rateId: "", ratePrice: undefined }, offered: delivery.tab === "store" ? delivery.offered : undefined };
}

/** «Dejar por definir»: the delivery of a sale or an order without one is emptied; its day returns to the saved one. */
export function leaveDeliveryUndefined(state: OrderViewState): DeliveryDraft {
  const { customer } = state.draft;
  return { tab: "none", sameAsCustomer: true, fields: blankFields(customer), day: savedDayOf(state) };
}

/** What a quotation of the chosen district changes in the delivery, or `null` when nothing. */
export function applyQuotation(state: OrderViewState, quotation: QuotationResponse): DeliveryDraft | null {
  const { delivery } = state.draft;
  const { tab, fields } = delivery;
  const saved = savedDelivery(state);
  const rate = quotation.rates.find((item) => item.optionId === fields.optionId);
  // The saved delivery stands whatever the quotation says; only the days its option offers today are learnt, also when it is turned off.
  if (keepsSavedDelivery(state) && saved) {
    const offered = quotation.savedOption?.dispatch ?? rate?.dispatch ?? null;
    return JSON.stringify(offered) === JSON.stringify(delivery.offered) ? null : { ...delivery, offered };
  }
  if (tab === "store") return null;
  if (fields.optionId !== "") {
    if (!rate) return { ...delivery, tab: "none", fields: { ...fields, optionId: "", courierId: null, rateId: "", agencyId: "", ratePrice: undefined }, day: savedDayOf(state), dayOption: undefined, offered: undefined };
    if (rate.id === fields.rateId) return null;
    // The same option priced again: its day stays.
    return { ...delivery, tab: rate.method, fields: ratedFields(delivery, rate, quotation), offered: rate.dispatch ?? null };
  }
  // With nothing saved, the only option of the district is chosen by itself.
  const only = quotation.rates.length === 1 ? quotation.rates[0] : undefined;
  return saved === null && only ? chooseRate(state, only, quotation) : null;
}

/** The transit time the order will have after saving, which dates the arrival. */
export function draftTransitDays(state: OrderViewState): TransitDays | null {
  const { delivery } = state.draft;
  const order = state.loaded?.order;
  const offered = delivery.offered as { days: readonly string[]; transitDays: TransitDays } | null | undefined;
  if (!order || !state.base || deliveryChangeOf(delivery, state.base) === "replace") return offered?.transitDays ?? null;
  const agreed = (order.deliveryTransitDays ?? null) as TransitDays | null;
  const added = delivery.day !== null && delivery.day !== savedDayOf(state) && offered?.days.includes(delivery.day) ? offered.transitDays : null;
  return agreed ?? added;
}

export type DispatchNotice = Readonly<{ kind: "cleared"; day: DispatchDate }> | Readonly<{ kind: "changes"; from: DispatchDate; to: DispatchDate }>;

/** What saving does to the saved day without the seller choosing it, said before saving. */
export function dispatchNotice(state: OrderViewState): DispatchNotice | null {
  const { delivery } = state.draft;
  const order = state.loaded?.order;
  const saved = savedDayOf(state);
  if (!order || !state.base || saved === null || deliveryChangeOf(delivery, state.base) !== "replace") return null;
  const hasArrival = (order.deliveryTransitDays ?? null) !== null;
  if (delivery.offered === null && delivery.day === null && hasArrival) return { kind: "cleared", day: saved };
  if (delivery.offered && !hasArrival && delivery.day !== null && delivery.day !== saved && !delivery.offered.days.includes(saved))
    return { kind: "changes", from: saved, to: delivery.day };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Estimate

export type Estimate = Readonly<{ subtotal: Money; delivery: Money; paid: Money; total: Money; balance: Money; excess: Money;
  /** The delivery fee the buyer pays the courier at destination: shown, never added to the total. */
  destinationFee?: Money | null;
  /** The delivery is paid at destination without a price: shown as «Se paga en destino», adds nothing. */
  destinationUnpriced?: boolean;
  /** The delivery's extra fee: shown in its own row; part of the total only when it is prepaid. */
  extraFee?: OrderExtraFee | null;
  /** What the order discount takes off the subtotal. */
  discount?: Money;
  /** The free delivery the order gets: what Yoyos stops charging and the minimum that gives it. */
  freeDelivery?: Readonly<{ terms: FreeDeliveryTerms; cost: Money }> | null }>;

const zero = (currency: Currency): Money => ({ amount: 0, currency });

/** The picker's or the prices read's variants known now, merged over what the state already knows. */
export function withPricing(state: OrderViewState, known: Readonly<Record<string, VariantPricing>>): OrderViewState {
  return { ...state, pricing: { ...state.pricing, ...known } };
}

/**
 * The price the screen estimates for a line, with the engine core uses. A variant already in the saved order is a kept line, also when the seller
 * removed it and added it again: it keeps its saved regular price unless its quantity changed and its variant has volume prices now, and the
 * promotion it stored. Any other line is new. Core decides on save.
 */
export function linePrice(state: OrderViewState, line: DraftLine): PricedLine {
  const quantity = quantityOf(line);
  const savedLine = state.base?.items.saved.find((saved) => saved.variantId === line.variantId);
  const pricing = state.pricing?.[line.variantId] ?? null;
  let regular: Money;
  if (savedLine) {
    const savedQuantity = quantityOf(savedLine);
    const stored = savedLine.regularPrice ?? savedLine.unitPrice;
    regular = quantity === null || savedQuantity === null ? stored : resolveLineUnitPrice({ kind: "kept", unitPrice: stored, quantity: savedQuantity, pricing }, quantity);
  } else regular = quantity === null || pricing === null ? line.regularPrice ?? line.unitPrice : resolveLineUnitPrice({ kind: "new", pricing }, quantity);
  return priceLine({ regularUnitPrice: regular, promotions: (savedLine ?? line).promotions ?? [], manual: line.discount?.value ?? null });
}

export const lineUnitPrice = (state: OrderViewState, line: DraftLine): Money => linePrice(state, line).unitPrice;

/** `day` moves only the dispatch day: the delivery, its author and its price stay. */
type DeliveryChange = "replace" | "amend" | "day";
function deliveryChangeOf(draft: DeliveryDraft, base: ViewBase): DeliveryChange {
  const saved = base.delivery.saved;
  if (placeKey(draft) === placeKey(saved)) return "day";
  if (saved.tab === "none" || saved.tab !== draft.tab) return "replace";
  if (draft.tab === "store") return "amend";
  const [now, before] = [draft.fields, saved.fields];
  return now.districtCode !== before.districtCode || now.rateId !== before.rateId || (draft.tab === "agency" && now.agencyId !== before.agencyId) ? "replace" : "amend";
}

/** Whether the place on screen is the saved delivery's, so its stored amounts, terms and author still apply. */
export function keepsSavedDelivery(state: OrderViewState): boolean {
  const { delivery } = state.draft;
  return state.base !== null && delivery.tab !== "none" && state.base.delivery.saved.tab !== "none" && deliveryChangeOf(delivery, state.base) !== "replace";
}

/**
 * True when saving would change something a boleta or factura contains: the products, or a delivery replacement (method, district, rate or agency, so the delivery charge).
 * The customer and the recipient, address, reference and document do not: the sale document carries none of them, also when «Igual que el cliente» copies a customer edit into the recipient.
 */
export function changesSaleDocument(state: OrderViewState): boolean {
  if (state.base === null) return false;
  const edited = unsavedParts(state);
  return edited.includes("items") || (edited.includes("delivery") && deliveryChangeOf(state.draft.delivery, state.base) === "replace");
}

/** The price of the chosen rate as the order would be charged: nothing when the rate is paid at destination. */
const chargeOfRate = (fields: DeliveryFields, price: Money | null, currency: Currency): Money => price === null || fields.rateAtDestination ? zero(currency) : price;

function deliveryCharge(state: OrderViewState, currency: Currency): Money {
  const { delivery } = state.draft;
  const savedCharge = state.loaded?.order.deliveryCharge ?? zero(currency);
  if (delivery.tab === "store") return zero(currency);
  if (state.base === null) return delivery.tab === "none" || delivery.fields.ratePrice === undefined ? zero(currency) : chargeOfRate(delivery.fields, delivery.fields.ratePrice, currency);
  if (delivery.tab === "none" || screenLocks(state).delivery !== null || deliveryChangeOf(delivery, state.base) !== "replace") return savedCharge;
  return delivery.fields.ratePrice !== undefined ? chargeOfRate(delivery.fields, delivery.fields.ratePrice, currency) : savedCharge;
}

/** Whether the delivery on screen is the saved one, so the order's stored amounts and terms apply to it. */
function usesSavedDelivery(state: OrderViewState): boolean {
  const { delivery } = state.draft;
  return state.base !== null && (delivery.fields.ratePrice === undefined || screenLocks(state).delivery !== null || deliveryChangeOf(delivery, state.base) !== "replace");
}

/**
 * The free delivery of what is on screen. A standing delivery keeps the one it has while the products reach its minimum (one it would
 * newly win is not anticipated: its zone is unknown here); a newly quoted one is decided as core does.
 */
function freeDeliveryOnScreen(state: OrderViewState, products: Money): Estimate["freeDelivery"] {
  const { delivery } = state.draft;
  if (delivery.tab === "store" || delivery.tab === "none") return null;
  const order = state.loaded?.order;
  const kept = order?.discounts?.freeDelivery?.terms ?? null;
  if (usesSavedDelivery(state)) return kept && order?.deliveryCost && products.amount >= kept.minimum.amount ? { terms: kept, cost: order.deliveryCost } : null;
  const cost = delivery.fields.ratePrice ?? null;
  const terms = freeDeliveryFor({ offers: delivery.fields.freeDeliveries ?? [], kept, products, zoneId: delivery.fields.rateZoneId ?? null, cost,
    payment: delivery.fields.rateAtDestination ? "at_destination" : "prepaid" });
  return terms && cost ? { terms, cost } : null;
}

/** The saved order had a free delivery and what is on screen charges for the delivery, here or to the courier. */
export function losesFreeDelivery(state: OrderViewState): boolean {
  if (!state.loaded?.order.discounts?.freeDelivery) return false;
  const totals = estimate(state);
  return totals.success && !totals.data.freeDelivery && state.draft.delivery.tab !== "store"
    && (totals.data.delivery.amount > 0 || (totals.data.destinationFee?.amount ?? 0) > 0 || totals.data.destinationUnpriced === true);
}

/** Whether a saved delivery was agreed to be paid at destination. */
export const isPaidAtDestination = (delivery: OrderAggregateResponse["delivery"]): boolean => delivery !== null && delivery.method !== "store" && delivery.pricing.deliveryPayment === "at_destination";

/** The fee the buyer pays at destination for the delivery on screen: the chosen rate's price, or the saved order's cost while the saved delivery stands. */
function destinationFee(state: OrderViewState): Money | null {
  const { delivery } = state.draft;
  if (delivery.tab === "store" || delivery.tab === "none") return null;
  const rated = delivery.fields.ratePrice;
  const usesSaved = state.base !== null && (rated === undefined || screenLocks(state).delivery !== null || deliveryChangeOf(delivery, state.base) !== "replace");
  if (!usesSaved) return rated !== undefined && delivery.fields.rateAtDestination ? rated : null;
  const order = state.loaded?.order;
  return order && isPaidAtDestination(order.delivery) ? order.deliveryCost : null;
}

/** Whether the delivery on screen is paid at destination without a price: the «Pago» panel shows «Se paga en destino» instead of an amount. */
function destinationUnpriced(state: OrderViewState): boolean {
  const { delivery } = state.draft;
  if (delivery.tab === "store" || delivery.tab === "none") return false;
  const rated = delivery.fields.ratePrice;
  const usesSaved = state.base !== null && (rated === undefined || screenLocks(state).delivery !== null || deliveryChangeOf(delivery, state.base) !== "replace");
  if (!usesSaved) return rated === null && delivery.fields.rateAtDestination === true;
  const order = state.loaded?.order;
  return order !== undefined && isPaidAtDestination(order.delivery) && order.deliveryCost === null;
}

/** The extra fee of the delivery on screen: the chosen rate's, or the saved order's while the saved delivery stands. */
function extraFeeOnScreen(state: OrderViewState): OrderExtraFee | null {
  const { delivery } = state.draft;
  if (delivery.tab === "store" || delivery.tab === "none") return null;
  const rated = delivery.fields.ratePrice;
  const usesSaved = state.base !== null && (rated === undefined || screenLocks(state).delivery !== null || deliveryChangeOf(delivery, state.base) !== "replace");
  if (!usesSaved) return rated !== undefined ? delivery.fields.rateExtraFee ?? null : null;
  const saved = state.loaded?.order.delivery;
  return saved && saved.method !== "store" ? saved.pricing.extraFee : null;
}

/** A new sale's draft payments that can be sent: each valid amount within what the rows above leave to collect. */
function sumPaid(state: OrderViewState, currency: Currency, total: Money): Result<Money, MoneyError> {
  if (state.loaded) return ok(state.loaded.order.paidAmount);
  const checks = draftPaymentChecks(state.draft.payments, total);
  return [...checks.values()].reduce<Result<Money, MoneyError>>((sum, check) => !sum.success || !check.amount ? sum : add(check.amount)(sum.data), ok(zero(currency)));
}

/** `amount` is the row's money when it can be sent (a valid amount within `left`), else null. */
export type DraftPaymentCheck = Readonly<{ left: Money; problem: PaymentAmountProblem | null; amount: Money | null }>;

/**
 * What each draft payment row of a new sale may still collect: the total minus the rows above it that can be sent, and the problem of its amount, if any.
 * An amount above that is refused here before core refuses the sale. Core decides; this only explains.
 */
export function draftPaymentChecks(payments: readonly PaymentRow[], total: Money): ReadonlyMap<string, DraftPaymentCheck> {
  const checks = new Map<string, DraftPaymentCheck>();
  let left: Money = total.amount > 0 ? total : zero(total.currency);
  for (const row of payments) {
    const checked = checkPaymentAmount(row.amount, left);
    checks.set(row.paymentId, { left, problem: checked.success ? null : checked.error.problem, amount: checked.success ? checked.data : null });
    if (!checked.success) continue;
    const rest = subtract(checked.data)(left);
    if (rest.success) left = rest.data;
  }
  return checks;
}

/** Subtotal, delivery, paid, total and balance or excess of what is on screen, with `shared/money`. Core recalculates on save. */
export function estimate(state: OrderViewState): Result<Estimate, MoneyError> {
  const currency = state.loaded?.order.total.currency ?? state.draft.currency;
  let subtotal: Result<Money, MoneyError> = ok(zero(currency));
  for (const line of state.draft.items) {
    if (!subtotal.success) return subtotal;
    const lineTotal = multiply(lineUnitPrice(state, line))(quantityOf(line) ?? 0);
    subtotal = lineTotal.success ? add(lineTotal.data)(subtotal.data) : lineTotal;
  }
  if (!subtotal.success) return subtotal;
  const orderDiscount = state.draft.orderDiscount;
  const discount = orderDiscount ? orderDiscountAmount(orderDiscount.value, subtotal.data) : zero(currency);
  const products = subtract(discount)(subtotal.data);
  if (!products.success) return products;
  const freeDelivery = freeDeliveryOnScreen(state, products.data);
  // A standing delivery that loses its free delivery charges its cost again, unless the courier collects it.
  const lost = !freeDelivery && usesSavedDelivery(state) && state.loaded?.order.discounts?.freeDelivery && state.draft.delivery.tab !== "store" && !isPaidAtDestination(state.loaded.order.delivery)
    ? state.loaded.order.deliveryCost : null;
  const delivery = freeDelivery ? zero(currency) : lost ?? deliveryCharge(state, currency);
  const extraFee = extraFeeOnScreen(state);
  const withDelivery = add(delivery)(products.data);
  const total = withDelivery.success && extraFee?.payment === "prepaid" ? add(extraFee.amount)(withDelivery.data) : withDelivery;
  if (!total.success) return total;
  const paid = sumPaid(state, currency, total.data);
  if (!paid.success) return paid;
  const owed = subtract(paid.data)(total.data);
  if (!owed.success) return owed;
  const balance = owed.data.amount > 0 ? owed.data : zero(currency);
  const excess = owed.data.amount < 0 ? multiply(owed.data)(-1) : ok(zero(currency));
  if (!excess.success) return excess;
  return ok({ subtotal: subtotal.data, delivery, paid: paid.data, total: total.data, balance, excess: excess.data, destinationFee: destinationFee(state), destinationUnpriced: destinationUnpriced(state), extraFee,
    discount, freeDelivery });
}

// ---------------------------------------------------------------------------------------------------------------------
// Invalid fields

export type InvalidReason = "quantity_required" | "quantity_max" | "currency_mismatch" | "too_many_lines" | "lines_required" | "amount_invalid"
  | "customer_incomplete" | "customer_invalid" | "delivery_incomplete" | "deliver_needs_payment";
/** A field the save refuses, in screen order. `id` names the line (its variant) or the draft payment. */
export type InvalidField = Readonly<{ section: "items" | "payments" | "customer" | "delivery"; field: string; id?: string; reason: InvalidReason }>;

function invalidItems(state: OrderViewState): readonly InvalidField[] {
  const marks: InvalidField[] = [];
  for (const line of state.draft.items) {
    if (line.unitPrice.currency !== state.draft.currency) marks.push({ section: "items", field: "line", id: line.variantId, reason: "currency_mismatch" });
    else if (quantityOf(line) === null) {
      const typed = Number(line.quantityText.trim());
      marks.push({ section: "items", field: "quantity", id: line.variantId, reason: /^\d+$/.test(line.quantityText.trim()) && typed > maxOrderLineQuantity ? "quantity_max" : "quantity_required" });
    }
  }
  if (state.base !== null && state.draft.items.length > maxOrderLines) marks.push({ section: "items", field: "lines", reason: "too_many_lines" });
  if (state.base !== null && state.draft.items.length === 0) marks.push({ section: "items", field: "lines", reason: "lines_required" });
  return marks;
}

function invalidCustomer(customer: CustomerDraft, required: boolean): readonly InvalidField[] {
  const fields = customerFields(customer);
  const [name, phone] = [fields.name.trim(), fields.phone.trim()];
  if (name === "" && phone === "") return required ? [{ section: "customer", field: "customerName", reason: "customer_incomplete" }] : [];
  if (name === "" || phone === "") return [{ section: "customer", field: name === "" ? "customerName" : "customerPhone", reason: "customer_incomplete" }];
  const parsed = newOrderCustomerSchema.safeParse({ name, phone });
  if (parsed.success) return [];
  const paths = new Set(parsed.error.issues.map((issue) => issue.path[0]));
  return [...(paths.has("name") ? ["customerName"] : []), ...(paths.has("phone") ? ["customerPhone"] : [])]
    .map((field) => ({ section: "customer", field, reason: "customer_invalid" }));
}

function invalidDelivery(delivery: DeliveryDraft, base: ViewBase | null): readonly InvalidField[] {
  const mark = (field: string): InvalidField => ({ section: "delivery", field, reason: "delivery_incomplete" });
  const { tab, fields } = delivery;
  // A district chosen without an option is a delivery half filled in; a saved delivery cannot be left without one.
  if (tab === "none") {
    const saved = base !== null && base.delivery.saved.tab !== "none";
    if (saved && fields.rateId !== "") return [mark("tab")];
    return fields.districtCode !== null ? [mark("rateId")] : saved ? [mark("districtCode")] : [];
  }
  const quoted = tab !== "store";
  const replaces = base === null || deliveryChangeOf(delivery, base) === "replace";
  const missing = [
    ...(quoted && !fields.districtCode ? ["districtCode"] : []),
    ...(quoted && (!fields.rateId || (replaces && fields.ratePrice === undefined)) ? ["rateId"] : []),
    ...(tab === "agency" && !fields.agencyId ? ["agencyId"] : []),
    ...(fields.name.trim() === "" ? ["name"] : []), ...(fields.phone.trim() === "" ? ["phone"] : []),
    ...(tab === "home" && fields.address.trim() === "" ? ["address"] : []),
    ...((tab === "agency" && fields.documentType === "absent") || (fields.documentType !== "absent" && fields.document.trim() === "") ? ["document"] : []),
  ];
  return missing.map(mark);
}

/** Invalid fields in screen order: products, payments, customer, delivery. The save buttons stay enabled and focus the first one. */
export function invalidFields(state: OrderViewState): readonly InvalidField[] {
  const { draft, base } = state;
  const locks = screenLocks(state);
  const edited = unsavedParts(state);
  const estimated = estimate(state);
  // A payment that is not an amount, or that the rows above it leave nothing to collect for, is refused by the save before core is asked.
  const checks = estimated.success ? draftPaymentChecks(draft.payments, estimated.data.total) : null;
  const payments = draft.payments.filter((payment) => checks?.get(payment.paymentId)?.problem != null)
    .map((payment): InvalidField => ({ section: "payments", field: "amount", id: payment.paymentId, reason: "amount_invalid" }));
  const customer = locks.customer === null && (base === null || edited.includes("customer")) ? invalidCustomer(draft.customer, customerRequired(state)) : [];
  // A day alone leaves the saved delivery as it is, so nothing of it is asked.
  const delivery = locks.delivery === null && (base === null || (edited.includes("delivery") && deliveryChangeOf(draft.delivery, base) !== "day")) ? invalidDelivery(draft.delivery, base) : [];
  const unpaid = base === null && draft.deliverImmediately && !(estimated.success && estimated.data.paid.amount > 0);
  const deliverNow: readonly InvalidField[] = unpaid ? [{ section: "delivery", field: "deliverImmediately", reason: "deliver_needs_payment" }] : [];
  return [...invalidItems(state), ...payments, ...customer, ...delivery, ...deliverNow];
}

// ---------------------------------------------------------------------------------------------------------------------
// Requests

function recipientOf(fields: DeliveryFields) {
  return { name: fields.name.trim(), phone: fields.phone.trim(),
    identity: fields.documentType === "absent" ? { kind: "absent" } : { kind: "document", documentType: fields.documentType, document: fields.document.trim() } };
}

function selectionOf(delivery: DeliveryDraft) {
  const { tab, fields } = delivery;
  const recipient = recipientOf(fields);
  return ratedDeliverySelectionSchema.safeParse(tab === "store" ? { method: "store", recipient }
    : tab === "home" ? { method: "home", recipient, rateId: fields.rateId, destination: { districtCode: fields.districtCode, address: fields.address.trim(), instructions: fields.instructions.trim() || null } }
    : { method: "agency", recipient, rateId: fields.rateId, districtCode: fields.districtCode, agencyId: fields.agencyId });
}

/** Price the seller saw for the chosen rate; a store pickup is free; `null` is a rate without price and `undefined` is no rate chosen. */
const expectedPriceOf = (delivery: DeliveryDraft, currency: Currency): Money | null | undefined => delivery.tab === "store" ? zero(currency) : delivery.fields.ratePrice;

function amendmentOf(delivery: DeliveryDraft) {
  const { tab, fields } = delivery;
  const recipient = recipientOf(fields);
  return tab === "home" ? { method: "home", recipient, address: fields.address.trim(), instructions: fields.instructions.trim() }
    : { method: tab, recipient };
}

const customerValueOf = (customer: CustomerDraft) => {
  const [name, phone] = [customerFields(customer).name.trim(), customerFields(customer).phone.trim()];
  return name === "" && phone === "" ? null : { name, phone };
};

/** The customer of a new sale in the shape of `orderCustomerInputSchema`: picked by id, or typed with its optional document. */
export function createCustomerOf(customer: CustomerDraft) {
  const value = customerValueOf(customer);
  if (value === null) return null;
  if (customer.kind === "picked") return { customerId: customer.customerId, ...value };
  if (customer.kind === "new" && customer.document) return { ...value, document: customer.document };
  return value;
}

/** What Editar cliente sends besides the typed copy: a pick assigns that customer, a Nuevo cliente creates one, an edited copy has no target. */
function editTargetOf(customer: CustomerDraft) {
  if (customer.kind === "picked") return { kind: "existing", customerId: customer.customerId };
  if (customer.kind === "new") return { kind: "new", document: customer.document };
  return undefined;
}

function deliveryRequest(delivery: DeliveryDraft, base: ViewBase, currency: Currency): Result<unknown, RequestError> {
  const pinned = { base: base.delivery.revision };
  const change = deliveryChangeOf(delivery, base);
  const dispatch = { day: delivery.day };
  // A day alone travels alone: sent with a change, core would record the seller as the author of the delivery.
  if (change === "day") return ok({ ...pinned, dispatch });
  if (change === "amend") return ok({ ...pinned, change: { kind: "amend", amendment: amendmentOf(delivery) }, ...delivery.day !== base.delivery.saved.day ? { dispatch } : {} });
  const selection = selectionOf(delivery);
  const expectedPrice = expectedPriceOf(delivery, currency);
  if (!selection.success || expectedPrice === undefined) return invalid("The delivery is incomplete");
  return ok({ ...pinned, change: { kind: "replace", selection: selection.data, expectedPrice }, dispatch });
}

const discountRequestOf = (discount: DraftDiscount | null | undefined) => discount ? { value: discount.value, reason: discount.reason } : null;

/** A line or order discount travels only when it changed: absent keeps the stored one, `null` removes it. */
function changedDiscount<K extends string>(key: K, draft: DraftDiscount | null | undefined, saved: DraftDiscount | null | undefined): Partial<Record<K, ReturnType<typeof discountRequestOf>>> {
  return discountKey(draft) === discountKey(saved) ? {} : { [key]: discountRequestOf(draft) } as Record<K, ReturnType<typeof discountRequestOf>>;
}

/**
 * The request of **Guardar cambios**: only the parts that differ, each with the revision it was pinned with. A change that would lose the free
 * delivery is refused by core unless `freeDeliveryLoss` accepts it.
 */
export function buildEditRequest(state: OrderViewState, freeDeliveryLoss: "refuse" | "accept" = "refuse"): Result<EditOrderRequest, RequestError> {
  const { draft, base } = state;
  const edited = unsavedParts(state);
  if (base === null || edited.length === 0) return err({ code: "NO_CHANGES", message: "There is nothing to save" });
  if (invalidFields(state).length > 0) return invalid("A field is invalid");
  const body: Record<string, unknown> = { operation: "save_changes" };
  if (edited.includes("items")) body.items = { base: base.items.revision, lines: draft.items.map((line) => ({ variantId: line.variantId, quantity: quantityOf(line),
    ...changedDiscount("discount", line.discount, base.items.saved.find((saved) => saved.variantId === line.variantId)?.discount) })),
  ...changedDiscount("orderDiscount", draft.orderDiscount, base.items.orderDiscount) };
  if (edited.includes("customer")) {
    const target = editTargetOf(draft.customer);
    body.customer = { base: base.customer.revision, value: customerValueOf(draft.customer), ...target ? { target } : {} };
  }
  if (edited.includes("delivery")) {
    const delivery = deliveryRequest(draft.delivery, base, draft.currency);
    if (!delivery.success) return delivery;
    body.delivery = delivery.data;
  }
  if (body.items || body.delivery) body.freeDeliveryLoss = freeDeliveryLoss;
  const parsed = editOrderRequestSchema.safeParse(body);
  return parsed.success ? ok(parsed.data) : invalid("The request does not pass its schema");
}

/** The request of **Guardar venta**, for `completeOrderSchema`; `branchId` is null while the business has no branches. */
export function buildCreateRequest(state: OrderViewState, branchId: string | null = null): Result<CompleteOrderRequest, RequestError> {
  const { draft } = state;
  if (draft.items.length === 0 || invalidFields(state).length > 0) return invalid("The sale is incomplete");
  const customer = createCustomerOf(draft.customer);
  let delivery: Record<string, unknown> | undefined;
  if (draft.delivery.tab !== "none") {
    const selection = selectionOf(draft.delivery);
    const expectedPrice = expectedPriceOf(draft.delivery, draft.currency);
    if (!selection.success || expectedPrice === undefined) return invalid("The delivery is incomplete");
    delivery = { delivery: selection.data, expectedPrice };
  }
  // A sale delivered on saving has nothing left to dispatch.
  const day = delivery && !draft.deliverImmediately ? draft.delivery.day : null;
  const parsed = completeOrderSchema.safeParse({
    ...(day ? { scheduledDispatchDate: day } : {}),
    id: draft.orderId, items: draft.items.map((line) => ({ variantId: line.variantId, quantity: quantityOf(line), ...line.discount ? { discount: discountRequestOf(line.discount) } : {} })),
    ...(draft.orderDiscount ? { orderDiscount: discountRequestOf(draft.orderDiscount) } : {}),
    ...(customer ? { customer } : {}),
    ...(draft.payments.length > 0 ? { payments: draft.payments.map((payment) => ({ paymentId: payment.paymentId, amount: { amount: Number(payment.amount), currency: draft.currency },
      ...choiceRequestFields(payment), deductStockIfPartial: payment.deductStockIfPartial })) } : {}),
    ...(delivery ? { delivery } : {}), ...(draft.deliverImmediately ? { deliverImmediately: true } : {}),
    ...(branchId ? { branchId } : {}),
  });
  return parsed.success ? ok(parsed.data) : invalid("The request does not pass its schema");
}

// ---------------------------------------------------------------------------------------------------------------------
// Refresh, save result, reset and discard

/** Applies the fresh saved state to the parts `takeFresh` selects. The other parts keep their draft and their pinned base. */
function pin(state: OrderViewState, fresh: LoadedOrder, takeFresh: (part: OrderPart, edited: boolean, sameAsFresh: boolean) => boolean): OrderViewState {
  const { base } = state;
  if (base === null) return state;
  const saved = partsOf(fresh);
  const freshBase = baseOf(saved, fresh.revisions);
  const take = new Set(parts.filter((part) => takeFresh(part, isEdited(part, state.draft, base), keyOf(part, state.draft) === keyOf(part, saved))));
  const known = new Set([...fresh.order.items.map((item) => item.variantId), ...base.items.saved.map((line) => line.variantId)]);
  const kept = state.draft.items.map((line) => {
    if (!known.has(line.variantId)) return line;
    const entry = fresh.lineCatalog === null ? undefined : fresh.lineCatalog[line.variantId];
    return { ...line, stock: entry?.stock ?? null, sellable: fresh.lineCatalog === null || entry !== undefined };
  });
  // A kept delivery draft stops mirroring once the fresh order locks the delivery; a fresh one keeps the box the seller left while the customer draft is kept.
  const delivery = take.has("delivery") ? { ...saved.delivery, sameAsCustomer: take.has("customer") ? saved.delivery.sameAsCustomer : !deliveryLocked(fresh.order) && state.draft.delivery.sameAsCustomer }
    : { ...state.draft.delivery, sameAsCustomer: !deliveryLocked(fresh.order) && state.draft.delivery.sameAsCustomer };
  return { ...state, loaded: fresh, base: {
    items: take.has("items") ? freshBase.items : base.items, customer: take.has("customer") ? freshBase.customer : base.customer,
    delivery: take.has("delivery") ? freshBase.delivery : base.delivery },
  draft: { ...state.draft, items: take.has("items") ? saved.items : kept, orderDiscount: take.has("items") ? saved.orderDiscount : state.draft.orderDiscount, customer: take.has("customer") ? saved.customer : state.draft.customer,
    delivery } };
}

/**
 * After a payment action or any revalidation: a part without unsaved edits, or whose draft already equals the fresh state (an in-doubt save that went through),
 * takes the fresh state and revision; any other edited part keeps both.
 */
export function refreshFromLoader(state: OrderViewState, fresh: LoadedOrder): OrderViewState {
  return pin(state, fresh, (_part, edited, sameAsFresh) => !edited || sameAsFresh);
}

/** After a successful **Guardar cambios**: every part is pinned again, except one with edits that were not sent. */
export function applySaveResult(state: OrderViewState, result: EditOrderResult): OrderViewState {
  const { applied, ...fresh } = result;
  return pin(state, fresh, (part, edited, sameAsFresh) => applied.includes(part) || !edited || sameAsFresh);
}

/**
 * After **Editar cliente** saved: the customer is pinned to the saved order and the other edits stay pending.
 * A delivery being edited with «Igual que el cliente» follows the new customer.
 */
export function applyCustomerSave(state: OrderViewState, result: EditOrderResult): OrderViewState {
  const next = applySaveResult(state, result);
  return unsavedParts(next).includes("delivery") ? setCustomer(next, next.draft.customer) : next;
}

/** **Descartar y recargar**: every part takes the fresh state and revision. */
export function reloadAll(state: OrderViewState, fresh: LoadedOrder): OrderViewState {
  return pin(state, fresh, () => true);
}

/** **Descartar cambios**: the given parts (all by default) return to their pinned saved state. */
export function discardChanges(state: OrderViewState, only: readonly OrderPart[] = parts): OrderViewState {
  const { base } = state;
  if (base === null) return state;
  const saved = savedParts(base);
  return { ...state, draft: { ...state.draft, items: only.includes("items") ? saved.items : state.draft.items, orderDiscount: only.includes("items") ? saved.orderDiscount : state.draft.orderDiscount,
    customer: only.includes("customer") ? saved.customer : state.draft.customer, delivery: only.includes("delivery") ? saved.delivery : state.draft.delivery } };
}

// ---------------------------------------------------------------------------------------------------------------------
// In-doubt check

export type InDoubtOutcome = "applied" | "not_applied" | "changed";

/**
 * Compares the re-read order with each part that was sent. All of them equal to the draft: applied. All equal to the pinned saved state:
 * not applied. Anything else, also a mix, was changed by someone else.
 */
export function inDoubtOutcome(reread: Order, draft: OrderViewDraft, base: ViewBase): InDoubtOutcome {
  const current = partsOf({ order: reread, lineCatalog: null });
  const sent = parts.filter((part) => isEdited(part, draft, base));
  const outcomes = sent.map((part) => keyOf(part, current) === keyOf(part, draft) ? "applied" : keyOf(part, current) === keyOf(part, savedParts(base)) ? "not_applied" : "changed");
  if (outcomes.length === 0 || outcomes.every((outcome) => outcome === "not_applied")) return "not_applied";
  return outcomes.every((outcome) => outcome === "applied") ? "applied" : "changed";
}

/** Whether a part the save did not send was saved by somebody else meanwhile. */
export function changedByOthers(reread: Order, draft: OrderViewDraft, base: ViewBase): boolean {
  const current = partsOf({ order: reread, lineCatalog: null });
  return parts.some((part) => !isEdited(part, draft, base) && keyOf(part, current) !== keyOf(part, savedParts(base)));
}

/** **Quitar descuentos**: every discount given by hand leaves the edit, without saving. Promotions stay. */
export function removeManualDiscounts(state: OrderViewState): OrderViewState {
  return { ...state, draft: { ...state.draft, orderDiscount: null, items: state.draft.items.map((line) => line.discount ? { ...line, discount: null } : line) } };
}

/** The units of the lines in another branch; a variant the catalog no longer offers keeps its line, with its stock unknown. */
export function withLineStock(state: OrderViewState, stock: ReadonlyMap<string, number>): OrderViewState {
  return { ...state, draft: { ...state.draft, items: state.draft.items.map((line) => ({ ...line, stock: stock.get(line.variantId) ?? null })) } };
}
