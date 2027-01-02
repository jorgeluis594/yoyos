import { orderBillingSchema } from "@shared/orders-billing";
import { maxBranches, orderPlaceSchema } from "@shared/contracts/branches";
import { customerDocumentSchema } from "@shared/contracts/customers";
import { freeDeliveryLossSchema, freeDeliveryLostDetails, lineDiscountRequestSchema, orderDiscountRequestSchema, orderDiscountsSchema, promotionSchema, sellerDiscountLimitDetails } from "@shared/contracts/order-discounts";
import { z } from "zod";
import { currencies } from "@shared/money";
import { moneySchema } from "@shared/contracts/money";
import { deliveryDistrictSchema, districtCodeSchema } from "@shared/contracts/location";
import { deliveryExtraFeeSchema, deliveryPaymentSchema, pickupPointSchema } from "@shared/contracts/delivery-settings";
import { orderRevisionSchema } from "@shared/contracts/order-revisions";
import { dispatchDateSchema } from "@shared/contracts/delivery-dispatch";
import { transitDaysSchema } from "@shared/dispatch-days";
import { maxOrderLines } from "@shared/orders-edit";
import { internationalPhonePattern } from "@shared/phone";
import { walletProviderFitsMethod, walletProviderSchema } from "@shared/wallet-providers";

export { dispatchDateSchema };

export const orderSelectionSchema = z.strictObject({
  id: z.uuid(),
  items: z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().positive().safe() })).min(1),
  /** The branch of the sale; without it core takes the only one the person sells in. */
  branchId: z.uuid().optional(),
});
export type OrderSelectionRequest = z.infer<typeof orderSelectionSchema>;

export const orderCustomerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("general_public") }),
  z.strictObject({ kind: z.literal("contact"), contactId: z.uuid(), name: z.string().nullable(), phone: z.string().nullable() }),
]);
export const orderBuyerSchema = z.strictObject({ contactId: z.uuid().nullable(), name: z.string().nullable(), phone: z.string().nullable() });
export const orderSourceSchema = z.enum(["manual", "whatsapp", "catalog"]);
/** Price the buyer wrote in the chat for one item; the order currency applies. */
export const mentionedPriceSchema = z.strictObject({ amount: moneySchema, units: z.number().int().min(1).max(99) });
export const orderItemSchema = z.strictObject({ id: z.uuid(), variantId: z.uuid(), productName: z.string(), variantAttributes: z.record(z.string(), z.string()), sku: z.string().nullable(), quantity: z.number().int().positive().safe(), unitPrice: z.number().nonnegative(), subtotal: z.number().nonnegative(), mentionedPrice: mentionedPriceSchema.nullable() });
export const orderSchema = z.strictObject({ number: z.number().int().safe().min(1001), id: z.uuid(), companyId: z.uuid(), sellerId: z.string().nullable(), buyer: orderBuyerSchema.nullable(), source: orderSourceSchema, paymentMethod: z.literal("digital_wallet"), completedAt: z.iso.datetime(), currency: z.enum(currencies), items: z.array(orderItemSchema).min(1), total: z.number().positive() });
export type OrderResponse = z.infer<typeof orderSchema>;

export { moneySchema } from "@shared/contracts/money";
const identitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("absent") }),
  z.strictObject({ kind: z.literal("document"), documentType: z.enum(["national_id", "passport", "foreign_id"]), document: z.string().trim().min(1) }),
]);
export const recipientSchema = z.strictObject({ name: z.string().trim().min(1), phone: z.string().trim().min(1), identity: identitySchema });
export const agencyRecipientSchema = z.strictObject({ name: z.string().trim().min(1), phone: z.string().trim().min(1),
  identity: z.strictObject({ kind: z.literal("document"), documentType: z.enum(["national_id", "passport", "foreign_id"]), document: z.string().trim().min(1) }) });
const homeDestinationSchema = z.strictObject({ address: z.string().trim().min(1).max(500), district: z.string().trim().min(1).max(120), instructions: z.string().trim().min(1).max(1000).nullable() });
const deliveryAuthorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("seller"), userId: z.string().trim().min(1) }),
  z.strictObject({ kind: z.literal("buyer") }),
]);
export const ratedDeliverySelectionSchema = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), recipient: recipientSchema, rateId: z.uuid(), destination: z.strictObject({
    districtCode: districtCodeSchema, address: z.string().trim().min(1).max(500), instructions: z.string().trim().max(1000).nullable(),
  }) }),
  z.strictObject({ method: z.literal("agency"), recipient: agencyRecipientSchema, rateId: z.uuid(),
    districtCode: districtCodeSchema, agencyId: z.uuid() }),
  z.strictObject({ method: z.literal("store"), recipient: recipientSchema }),
]);
export const setRatedOrderDeliverySchema = z.strictObject({ delivery: ratedDeliverySelectionSchema, expectedPrice: moneySchema.nullable() });
export type RatedDeliverySelectionRequest = z.infer<typeof ratedDeliverySelectionSchema>;
export type SetRatedOrderDeliveryRequest = z.infer<typeof setRatedOrderDeliverySchema>;
/** `PUT /api/orders/:id/delivery`. */
export const updateOrderDeliveryRequestSchema = setRatedOrderDeliverySchema.extend({ freeDeliveryLoss: freeDeliveryLossSchema.optional() });

const amendedReference = z.string().trim().max(1000).nullable().transform((value) => value || null);
/** A correction of who receives, and of a home address: it keeps the agreed price and agency. */
export const deliveryAmendmentSchema = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), recipient: recipientSchema, address: z.string().trim().min(1).max(500), instructions: amendedReference }),
  z.strictObject({ method: z.literal("agency"), recipient: agencyRecipientSchema }),
  z.strictObject({ method: z.literal("store"), recipient: recipientSchema }),
]);
/** The three bodies of the delivery route: a new delivery, a correction of it, or only the dispatch day. An absent day leaves the saved one. */
export const changeOrderDeliveryRequestSchema = z.union([
  updateOrderDeliveryRequestSchema.extend({ scheduledDispatchDate: dispatchDateSchema.nullable().optional() }),
  z.strictObject({ amendment: deliveryAmendmentSchema, scheduledDispatchDate: dispatchDateSchema.nullable().optional() }),
  z.strictObject({ scheduledDispatchDate: dispatchDateSchema.nullable() }),
]);
export type ChangeOrderDeliveryRequest = z.input<typeof changeOrderDeliveryRequestSchema>;

/** The customer a seller types by hand when creating an order; saved as the order buyer. */
export const newOrderCustomerSchema = z.strictObject({ name: z.string().trim().min(1).max(120), phone: z.string().regex(internationalPhonePattern) });
export type NewOrderCustomer = z.infer<typeof newOrderCustomerSchema>;

/** The customer of a new order: one a seller picked, or one typed (Nuevo cliente, and the installed app's `{ name, phone }`, which stays valid). */
export const orderCustomerInputSchema = z.union([
  z.strictObject({ customerId: z.uuid(), name: newOrderCustomerSchema.shape.name, phone: newOrderCustomerSchema.shape.phone }),
  z.strictObject({ ...newOrderCustomerSchema.shape, document: customerDocumentSchema.optional() }),
]);
export type OrderCustomerInputJson = z.infer<typeof orderCustomerInputSchema>;

/** `POST /api/orders/pending` and `/immediate-sale`: the selection and, optionally, the customer. */
export const pendingOrderSchema = orderSelectionSchema.extend({ customer: orderCustomerInputSchema.optional() });

/**
 * A payment the seller records: the catalog shape (installed apps and a company whose list is known empty) or a method of the company's list.
 * Core accepts both; the clients decide which one applies.
 */
const catalogPaymentInput = { paymentId: z.uuid(), amount: moneySchema,
  method: z.enum(["digital_wallet", "bank_transfer"]), walletProvider: walletProviderSchema.optional(), deductStockIfPartial: z.boolean() };
const listedPaymentInput = { paymentId: z.uuid(), amount: moneySchema, paymentMethodId: z.uuid(), deductStockIfPartial: z.boolean() };
const walletProviderRule = { message: "Only a digital wallet has a provider" };
export const paymentInputSchema = z.union([
  z.strictObject(catalogPaymentInput).refine(walletProviderFitsMethod, walletProviderRule),
  z.strictObject(listedPaymentInput),
]);

export const completeOrderSchema = orderSelectionSchema.extend({
  items: z.array(orderSelectionSchema.shape.items.element.extend({ discount: lineDiscountRequestSchema.optional() })).min(1),
  orderDiscount: orderDiscountRequestSchema.optional(),
  customer: orderCustomerInputSchema.optional(),
  payments: z.array(paymentInputSchema).optional(),
  delivery: setRatedOrderDeliverySchema.optional(),
  deliverImmediately: z.boolean().optional(),
  shipImmediately: z.boolean().optional(),
  deferStockDeduction: z.boolean().optional(),
  scheduledDispatchDate: dispatchDateSchema.optional(),
});
export const createRatedOrderSchema = completeOrderSchema.extend({ delivery: setRatedOrderDeliverySchema });
export type CreateRatedOrderRequest = z.infer<typeof createRatedOrderSchema>;
export type CompleteOrderRequest = z.infer<typeof completeOrderSchema>;
export const createOrderSchema = z.union([
  completeOrderSchema,
  orderSelectionSchema.extend({
    payment: z.strictObject({ method: z.literal("digital_wallet") }),
    delivery: z.strictObject({ method: z.literal("handover") }),
    customer: orderCustomerInputSchema.optional(),
    scheduledDispatchDate: dispatchDateSchema.optional(),
  }),
]);
export type CreateOrderRequest = z.infer<typeof createOrderSchema>;
const settingsVersionSchema = z.number().int().min(0).max(2147483647);
const deliveryPricingSchema = z.strictObject({ quotationId: z.uuid(), rateId: z.uuid(), optionId: z.uuid(), settingsVersion: settingsVersionSchema,
  deliveryPayment: deliveryPaymentSchema, extraFee: deliveryExtraFeeSchema.nullable() });
export const homeDeliverySnapshotSchema = z.strictObject({ method: z.literal("home"), recipient: recipientSchema,
  destination: homeDestinationSchema.extend(deliveryDistrictSchema.shape), pricing: deliveryPricingSchema, recordedBy: deliveryAuthorSchema });
const snapshotCourierSchema = z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(120) });
const snapshotAgencySchema = z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(500), location: deliveryDistrictSchema });
export const agencyDeliverySnapshotSchema = z.strictObject({ method: z.literal("agency"), recipient: agencyRecipientSchema,
  destination: deliveryDistrictSchema, pricing: deliveryPricingSchema, courier: snapshotCourierSchema, agency: snapshotAgencySchema, recordedBy: deliveryAuthorSchema });
export const storeDeliverySnapshotSchema = z.strictObject({ method: z.literal("store"), recipient: recipientSchema,
  pickupPoint: pickupPointSchema, settingsVersion: settingsVersionSchema, recordedBy: deliveryAuthorSchema });
export const deliverySnapshotSchema = z.discriminatedUnion("method",
  [homeDeliverySnapshotSchema, agencyDeliverySnapshotSchema, storeDeliverySnapshotSchema]);
const reportDataSchema = z.strictObject({ receiptImageId: z.uuid(), reportedAt: z.iso.datetime() });
const amountMismatchSchema = z.strictObject({ provider: walletProviderSchema, amount: moneySchema,
  code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: z.iso.datetime() });
const walletPaymentReferenceSchema = z.strictObject({ id: z.uuid(), code: z.string().nullable(), occurredAt: z.iso.datetime() });
const confirmationDataSchema = z.strictObject({ confirmedAt: z.iso.datetime(),
  confirmedBy: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("seller"), userId: z.string().min(1) }), z.strictObject({ kind: z.literal("system") }), z.strictObject({ kind: z.literal("legacy") })]),
  walletPayment: walletPaymentReferenceSchema.optional(),
  evidence: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("manual") }), z.strictObject({ kind: z.literal("buyer_report"), report: reportDataSchema })]) });
export const rejectionDataSchema = z.strictObject({ report: reportDataSchema, rejectedAt: z.iso.datetime(), rejectedBy: z.string().min(1),
  reason: z.string().min(1).max(200).nullable() });
const paymentIdentitySchema = { id: z.uuid(), orderId: z.uuid() };
export const paymentSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...paymentIdentitySchema, status: z.literal("reported"), currency: z.enum(currencies),
    amount: z.null(), method: z.null(), data: reportDataSchema.extend({ amountMismatch: amountMismatchSchema.nullable(),
      /** Only for a client that sends `x-order-chat-additions`. */
      productsAddedAfterReport: z.literal(true).optional() }) }),
  z.strictObject({ ...paymentIdentitySchema, status: z.literal("confirmed"), amount: moneySchema,
    method: z.enum(["digital_wallet", "bank_transfer"]), walletProvider: walletProviderSchema.optional(), data: confirmationDataSchema })
    .refine(walletProviderFitsMethod, { message: "Only a digital wallet has a provider" }),
  z.strictObject({ ...paymentIdentitySchema, status: z.literal("voided"), amount: moneySchema,
    method: z.enum(["digital_wallet", "bank_transfer"]), walletProvider: walletProviderSchema.optional(),
    data: confirmationDataSchema.extend({ voidedAt: z.iso.datetime(), voidedBy: z.string().min(1) }) })
    .refine(walletProviderFitsMethod, { message: "Only a digital wallet has a provider" }),
  z.strictObject({ ...paymentIdentitySchema, status: z.literal("rejected"), currency: z.enum(currencies),
    amount: z.null(), method: z.null(), data: rejectionDataSchema }),
]);
export const orderStockDueSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("waiting"), shortItems: z.array(z.strictObject({
    variantId: z.uuid(), available: z.number().int().nonnegative().safe() })).min(1) }),
  /** The order's stock was deducted, but an edit added units that did not fit yet. */
  z.strictObject({ kind: z.literal("partial_waiting"), shortItems: z.array(z.strictObject({
    variantId: z.uuid(), available: z.number().int().nonnegative().safe() })).min(1) }),
  z.strictObject({ kind: z.literal("deducting") }),
]);
export type OrderStockDue = z.infer<typeof orderStockDueSchema>;
/** The current number and username of the buyer's WhatsApp contact; the number is in international format. */
export const buyerContactSchema = z.strictObject({ phone: z.string().regex(internationalPhonePattern).nullable(), username: z.string().nullable() });
export const orderAggregateSchema = z.strictObject({ checkoutEnabledAt: z.iso.datetime().nullable(), checkoutConfirmedAt: z.iso.datetime().nullable(), number: z.number().int().safe().min(1001), id: z.uuid(), companyId: z.uuid(), sellerId: z.string().nullable(), buyer: orderBuyerSchema.nullable(), buyerContact: buyerContactSchema.nullable(), source: orderSourceSchema,
  createdAt: z.iso.datetime(), scheduledDispatchDate: dispatchDateSchema.nullable(), shippedAt: z.iso.datetime().nullable(), deliveredAt: z.iso.datetime().nullable(), /** Who marked the delivery when it was not a person: the reader, from the buyer's words. Only for a client that sends `x-order-fulfillment-authors`. */ deliveredBy: z.literal("buyer_message").nullable().optional(), /** The courier whose voucher marked the dispatch, when a person did not. Same header. */ shippedByVoucher: z.strictObject({ courier: z.string() }).nullable().optional(), completedAt: z.iso.datetime().nullable(), cancelledAt: z.iso.datetime().nullable(), stockDeductedAt: z.iso.datetime().nullable(), status: z.enum(["active", "cancelled", "completed"]),
  paymentStatus: z.enum(["pending", "paid"]), paidAmount: moneySchema, balanceDue: moneySchema, overpaidAmount: moneySchema,
  cancelled: z.boolean(), delivery: deliverySnapshotSchema.nullable(), deliveryStatus: z.enum(["pending", "shipped", "delivered"]),
  stockDeducted: z.boolean(), stockDue: orderStockDueSchema.nullable(),
  /** Only for a client that sends `orderInStoreHeader`, on an order sold in store. */
  inStore: z.literal(true).optional(),
  /** Sent only to a client that knows branches, in a business with the feature on. */
  place: orderPlaceSchema.optional(), items: z.array(z.strictObject({ id: z.uuid(), variantId: z.uuid(), productName: z.string(),
    variantAttributes: z.record(z.string(), z.string()), sku: z.string().nullable(), quantity: z.number().int().positive().safe(),
    unitPrice: moneySchema, subtotal: moneySchema, mentionedPrice: mentionedPriceSchema.nullable() })).min(1), payments: z.array(paymentSchema),
  itemsTotal: moneySchema, deliveryCost: moneySchema.nullable(), deliveryCharge: moneySchema, extraFeeCharge: moneySchema, total: moneySchema,
  /** Set while the order has a live boleta or factura; items and priced delivery changes are refused meanwhile. `in_doubt` covers a tax submission that is queued or unconfirmed. */
  taxSubmissionLock: z.strictObject({ status: z.enum(["issued", "in_doubt"]) }).nullable(),
  /** The buyer's billing data, the prefill of the order's boleta or factura. Core always sends it; missing means none. */
  billing: orderBillingSchema.nullable().optional(),
  /** The items revision, the base a mobile edit sends back. */
  revisions: z.strictObject({ items: orderRevisionSchema }),
  /** The agreed transit time, sent only to a client that reads dispatch days (`x-delivery-dispatch`). */
  deliveryTransitDays: transitDaysSchema.nullable().optional(),
  /** Sent only to a client that reads discounts. */
  discounts: orderDiscountsSchema.optional(),
  /** Only sent by GET /api/orders/:id/aggregate. Missing means unknown, never "no link": the client falls back to POST /checkout-link. */
  checkoutLink: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("ready"), url: z.url(), sendUrl: z.url().nullable() }), z.strictObject({ kind: z.literal("subdomain_required") })]).optional() });
export type OrderAggregateResponse = z.infer<typeof orderAggregateSchema>;
export const listOrderAggregatesSchema = z.strictObject({
  search: z.string().max(120).optional(),
  view: z.enum(["all", "unpaid", "undelivered"]).optional(),
  page: z.coerce.number().int().positive().safe().default(1),
  customer: z.enum(["all", "general_public"]).default("all"),
  createdFrom: z.iso.datetime().optional(), createdBefore: z.iso.datetime().optional(),
  deliveryStatus: z.enum(["pending", "shipped", "delivered"]).optional(), courierId: z.uuid().optional(),
  scheduledFrom: dispatchDateSchema.optional(), scheduledThrough: dispatchDateSchema.optional(),
  unscheduled: z.literal("true").optional(),
  /** Branches of the orders, comma separated; none means all. */
  branchIds: z.string().transform((value) => value.split(",")).pipe(z.array(z.uuid()).min(1).max(maxBranches)).optional(),
  shippedFrom: z.iso.datetime().optional(), shippedBefore: z.iso.datetime().optional(),
}).refine((value) => Number.isSafeInteger((value.page - 1) * 20),
    { message: "Page exceeds safe offset", path: ["page"] })
  .refine((value) => !value.createdFrom || !value.createdBefore ||
    new Date(value.createdFrom).getTime() < new Date(value.createdBefore).getTime(),
    { message: "Invalid date interval", path: ["createdBefore"] });
export type ListOrderAggregatesRequest = z.infer<typeof listOrderAggregatesSchema>;
export const orderAggregateSummarySchema = orderAggregateSchema.pick({ checkoutEnabledAt: true, checkoutConfirmedAt: true, number: true, id: true, createdAt: true, scheduledDispatchDate: true, shippedAt: true, deliveredAt: true, completedAt: true, status: true,
  paymentStatus: true, deliveryStatus: true, stockDeducted: true, buyer: true, buyerContact: true, source: true, sellerId: true, total: true, balanceDue: true })
  .extend({ courier: snapshotCourierSchema.nullable().optional(),
    /** Something in the order needs the seller's review: an active WhatsApp order with changes, marks or points not reviewed yet. */
    toReview: z.boolean() });
export const listOrderAggregatesResponseSchema = z.strictObject({ items: z.array(orderAggregateSummarySchema),
  page: z.number().int().positive(), pageSize: z.literal(20), total: z.number().int().nonnegative() });
export type ListOrderAggregatesResponse = z.infer<typeof listOrderAggregatesResponseSchema>;
export const updateOrderShippingSchema = z.strictObject({
  scheduledDispatchDate: dispatchDateSchema.nullable().optional(),
  status: z.enum(["shipped", "delivered"]).optional(),
}).refine((value) => value.scheduledDispatchDate !== undefined || value.status !== undefined,
  { message: "At least one field is required" });
export type UpdateOrderShippingRequest = z.infer<typeof updateOrderShippingSchema>;
const paymentSource = { source: z.enum(["manual", "buyer_report"]).optional() };
export const registerPaymentSchema = z.union([
  z.strictObject({ ...catalogPaymentInput, ...paymentSource }).refine(walletProviderFitsMethod, walletProviderRule),
  z.strictObject({ ...listedPaymentInput, ...paymentSource }),
]);
export type RegisterPaymentRequest = z.infer<typeof registerPaymentSchema>;
/** `GET /api/orders/:id/payment-methods`: the real kind and method of each confirmed or voided payment, outside the strict aggregate that installed apps parse. */
export const orderPaymentMethodsResponseSchema = z.strictObject({ payments: z.array(z.strictObject({ paymentId: z.uuid(),
  kind: z.enum(["digital_wallet", "bank_transfer", "cash"]),
  paymentMethod: z.strictObject({ id: z.uuid(), name: z.string().min(1) }).nullable() })) });
export type OrderPaymentMethodsResponse = z.infer<typeof orderPaymentMethodsResponseSchema>;
export const registerPaymentResponseSchema = z.strictObject({ order: orderAggregateSchema });
export type RegisterPaymentResponse = z.infer<typeof registerPaymentResponseSchema>;
export const rejectPaymentSchema = z.strictObject({ reason: z.string().max(1000).nullable() });
export type RejectPaymentRequest = z.infer<typeof rejectPaymentSchema>;
export const reportPaymentSchema = z.strictObject({ paymentId: z.uuid(), receiptImageId: z.uuid() });
export const reportPaymentResponseSchema = z.strictObject({ paymentId: z.uuid(), status: z.literal("reported") });
export const buyerPaymentViewSchema = z.strictObject({ orderId: z.uuid(), total: moneySchema, deliveryCharge: moneySchema,
  availability: z.enum(["available", "delivery_quote_pending", "checkout_pending", "cancelled"]).default("available"),
  paidAmount: moneySchema, balanceDue: moneySchema, paymentStatus: z.enum(["pending", "paid"]),
  methods: z.array(z.discriminatedUnion("method", [
    z.strictObject({ id: z.uuid(), name: z.string().min(1), method: z.literal("digital_wallet"), provider: z.string(), holder: z.string(), phone: z.string().optional(), imageUrl: z.url() }),
    z.strictObject({ id: z.uuid(), name: z.string().min(1), method: z.literal("bank_transfer"), bank: z.string(), holder: z.string(), accountNumber: z.string(), cci: z.string().nullable(), imageUrl: z.url().nullable() }),
  ])),
  payments: z.array(z.strictObject({ id: z.uuid(), status: z.enum(["reported", "confirmed", "voided", "rejected"]),
    amount: moneySchema.nullable(), receiptImageUrl: z.url().nullable(),
    rejectionReason: z.string().nullable(), reportedAt: z.iso.datetime().nullable() })
    .refine((payment) => payment.status !== "reported" || payment.reportedAt !== null, { message: "A reported payment has a report date" })),
  rejectedReport: z.strictObject({ reason: z.string().nullable() }).nullable() });
export type BuyerPaymentView = z.infer<typeof buyerPaymentViewSchema>;

export const listOrdersSchema = z.strictObject({
  page: z.coerce.number().int().positive().safe().default(1),
  customer: z.enum(["all", "general_public"]).default("all"),
  completedFrom: z.iso.datetime().optional(),
  completedBefore: z.iso.datetime().optional(),
}).refine((value) => Number.isSafeInteger((value.page - 1) * 20),
    { message: "Page exceeds safe offset", path: ["page"] })
  .refine((value) => !value.completedFrom || !value.completedBefore ||
    new Date(value.completedFrom).getTime() < new Date(value.completedBefore).getTime(),
    { message: "Invalid date interval", path: ["completedBefore"] });
export type ListOrdersRequest = z.infer<typeof listOrdersSchema>;
export const orderSummarySchema = orderSchema.pick({ number: true, id: true, completedAt: true, buyer: true, source: true, sellerId: true, currency: true, total: true });
export const listOrdersResponseSchema = z.strictObject({ items: z.array(orderSummarySchema), page: z.number().int().positive(), pageSize: z.literal(20), total: z.number().int().nonnegative() });
export const orderCatalogProductSchema = z.strictObject({ id: z.uuid(), name: z.string(), currency: z.enum(currencies),
  variants: z.array(z.strictObject({ id: z.uuid(), attributes: z.record(z.string(), z.string()), sku: z.string().nullable(), price: z.number().positive(), stock: z.number().int().nonnegative().safe(),
    // Bare numbers in the product's currency, as `price`; sorted by minQuantity, empty when the variant has no tiers.
    volumePrices: z.array(z.strictObject({ minQuantity: z.number().int().min(2), unitPrice: z.number().positive() })) })),
  /** The product's active promotions, sent only to a client that reads discounts; the prices above are then the regular ones. */
  promotions: z.array(promotionSchema).optional() });
export const orderCatalogSchema = z.array(orderCatalogProductSchema);
/** A product of the picker of the app (`view=picker`): the catalog product with its photo. */
export const pickerProductSchema = orderCatalogProductSchema.extend({ photoUrl: z.url().nullable() });
export const pickerCatalogSchema = z.array(pickerProductSchema);
/** `GET /api/orders/variant-prices?variantIds=a,b`: 1 to maxOrderLines distinct UUIDs, comma separated. */
export const variantPricesQuerySchema = z.strictObject({ variantIds: z.string().transform((value) => value.split(","))
  .pipe(z.array(z.uuid()).min(1).max(maxOrderLines).refine((values) => new Set(values).size === values.length)) });
/** Sale price and tiers of the company's variants, any status; only the variants found. Money, as the order item prices the edit screens show next to it. */
export const variantPricesResponseSchema = z.array(z.strictObject({ variantId: z.uuid(), salePrice: moneySchema,
  volumePrices: z.array(z.strictObject({ minQuantity: z.number().int().min(2), unitPrice: moneySchema })),
  promotions: z.array(promotionSchema).optional() }));
export const orderApiIssueSchema = z.strictObject({
  field: z.string(), reason: z.string(), index: z.number().int().nonnegative().optional(), variantId: z.uuid().optional(),
});
export type OrderApiIssue = z.infer<typeof orderApiIssueSchema>;
export const orderApiErrorSchema = z.strictObject({
  code: z.enum([
    "INVALID_INPUT", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE",
    "INVALID_ORDER", "CURRENCY_MISMATCH", "VARIANT_NOT_FOUND",
    "INSUFFICIENT_STOCK", "ORDER_ALREADY_EXISTS", "ORDER_NOT_FOUND", "SERVICE_UNAVAILABLE",
    "INVALID_PAYMENT", "PAYMENT_CONFLICT", "PAYMENT_NOT_FOUND", "RECEIPT_NOT_FOUND", "INVALID_TRANSITION", "DELIVERY_LOCKED", "PAYMENT_REQUIRED",
    "STOCK_NOT_DEDUCTED", "ORDER_CANCELLED", "DELIVERY_UNAVAILABLE",
    "DELIVERY_METHOD_DISABLED", "INTERNAL_ERROR", "RATE_UNAVAILABLE", "TOTAL_CHANGED", "INVALID_DISTRICT", "INVALID_DELIVERY_RATE", "SUBDOMAIN_REQUIRED",
    "PAYMENT_EXCEEDS_BALANCE", "CUSTOMER_NOT_FOUND", "PAYMENT_METHOD_NOT_FOUND",
    "INVALID_DISCOUNT", "DISCOUNTS_COVER_PRODUCTS", "SELLER_DISCOUNT_LIMIT", "FREE_DELIVERY_LOST",
    "BRANCH_NOT_ALLOWED", "BRANCH_REQUIRED",
  ]),
  error: z.string(),
  issues: z.array(orderApiIssueSchema).optional(),
  currentPrice: moneySchema.extend({ amount: z.number().finite().nonnegative().max(9999999999999.99).multipleOf(0.01) }).optional(),
  /** Sent only with PAYMENT_EXCEEDS_BALANCE: what is still left to collect. */
  balanceDue: moneySchema.optional(),
  /** Sent only with SELLER_DISCOUNT_LIMIT. */
  cause: sellerDiscountLimitDetails.cause.optional(), maximum: sellerDiscountLimitDetails.maximum.optional(), discounts: sellerDiscountLimitDetails.discounts.optional(),
  /** Sent only with FREE_DELIVERY_LOST. */
  reason: freeDeliveryLostDetails.reason.optional(), minimum: freeDeliveryLostDetails.minimum.optional(), products: freeDeliveryLostDetails.products.optional(),
  deliveryCharge: freeDeliveryLostDetails.deliveryCharge.optional(), total: freeDeliveryLostDetails.total.optional(),
});
export type OrderApiError = z.infer<typeof orderApiErrorSchema>;
export const orderActionErrorSchema = z.strictObject({ code: z.string(), error: z.string(), currentPrice: orderApiErrorSchema.shape.currentPrice, variantId: z.uuid().optional(),
  cause: orderApiErrorSchema.shape.cause, maximum: orderApiErrorSchema.shape.maximum, discounts: orderApiErrorSchema.shape.discounts });
/** «Nueva venta» loads no catalog: the picker asks for products on demand. `orderId` is the id of the sale being typed, kept across save attempts. */
export const newOrderLoaderSchema = z.strictObject({ base: z.string(), orderId: z.uuid(), currency: moneySchema.shape.currency });
export const orderListDatePresets = ["today", "yesterday", "last7", "last30", "month", "range"] as const;
export const orderListPaymentOptions = ["none", "partial", "paid", "to_review"] as const;
export const orderListDeliveryOptions = ["pending", "shipped", "delivered"] as const;
/** Pending orders by scheduled dispatch day: before today, or today. */
export const orderListDispatchOptions = ["overdue", "today"] as const;
export const orderListMethodOptions = ["home", "agency", "store"] as const;
export const orderListSourceOptions = ["manual", "whatsapp", "catalog", "in_store"] as const;
const listOptions = <T extends string>(values: readonly [T, ...T[]]) => z.array(z.enum(values)).min(1).optional();
/** The web sales list's search, toggles and drawer filters, as the page's address holds them. */
export const orderListFiltersSchema = z.strictObject({
  search: z.string().max(120).optional(), page: z.number().int().positive().safe(),
  unpaid: z.boolean(), undelivered: z.boolean(),
  date: z.enum(orderListDatePresets).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
  payment: listOptions(orderListPaymentOptions), delivery: listOptions(orderListDeliveryOptions), dispatch: listOptions(orderListDispatchOptions),
  method: listOptions(orderListMethodOptions), source: listOptions(orderListSourceOptions),
  category: z.uuid().optional(), customer: z.enum(["all", "general_public"]),
  branch: z.array(z.uuid()).min(1).optional(),
});
export type OrderListFilters = z.infer<typeof orderListFiltersSchema>;
export const orderListLoaderSchema = z.strictObject({ list: listOrderAggregatesResponseSchema.extend({ items: z.array(orderAggregateSummarySchema.extend({ itemCount: z.number().int().positive().safe(), balanceDue: moneySchema,
  deliveryMethod: z.enum(["home", "agency", "pickup", "none"]), district: z.string().nullable() })) }), filters: orderListFiltersSchema, base: z.string(),
  counts: z.strictObject({ unpaid: z.number().int().nonnegative(), undelivered: z.number().int().nonnegative() }),
  categories: z.array(z.strictObject({ id: z.uuid(), name: z.string() })), today: z.iso.date(),
  /** The branches to filter by; empty with the feature off. */
  branches: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
  courierUploadFormats: z.array(z.strictObject({ id: z.string(), name: z.string() })) });
/** The orders of one customer: the fields «Ventas» cells read, without the web list's dispatch fields. */
export const customerOrderPageSchema = listOrderAggregatesResponseSchema.extend({ items: z.array(orderAggregateSummarySchema.extend({ balanceDue: moneySchema })) });
export const orderListCountSchema = z.strictObject({ total: z.number().int().nonnegative() });
export const orderDetailLoaderSchema = z.strictObject({ order: orderAggregateSchema, base: z.string(), manualPaymentId: z.uuid(),
  receiptUrls: z.record(z.string(), z.url()) });

export const cancelOrderParamsSchema = z.strictObject({ id: z.uuid() });
export const cancelOrderResponseSchema = orderAggregateSchema.extend({ status: z.literal("cancelled"), cancelled: z.literal(true),
  deliveryStatus: z.literal("pending"), deliveredAt: z.null(), completedAt: z.null() });
export const cancelOrderErrorSchema = orderApiErrorSchema.extend({ code: z.enum([
  "INVALID_INPUT", "ORDER_NOT_FOUND", "INVALID_TRANSITION", "INVALID_ORDER", "INVALID_PAYMENT", "CURRENCY_MISMATCH", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR",
]) });
export type CancelOrderResponse = z.infer<typeof cancelOrderResponseSchema>;
export type CancelOrderParams = z.infer<typeof cancelOrderParamsSchema>;
export type CancelOrderHttpError = z.infer<typeof cancelOrderErrorSchema>;
