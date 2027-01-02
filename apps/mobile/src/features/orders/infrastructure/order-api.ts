import type { OrderSubmission } from "@mobile/features/orders/domain/order-draft";
import { estimatedExtraFeeCharge } from "@mobile/features/orders/domain/order-estimates";
import type { CancelledOrderState, CancellationOrderState, CancellationRequestError } from "@mobile/features/orders/application/cancel-order";
import { cancelOrderParamsSchema, cancelOrderResponseSchema, cancelOrderErrorSchema } from "@shared/contracts/orders";
import { orderCustomerResponseSchema } from "@shared/contracts/customers";
import { checkoutLinkSchema } from "@shared/contracts/order-checkout";
import { addOrderItemRequestSchema, orderItemPhotosResponseSchema, type AddOrderItemRequest, editOrderItemsErrorSchema, editOrderItemsRequestSchema, editOrderItemsResponseSchema, type EditOrderItemsRequest, type EditOrderItemsResponse } from "@shared/contracts/order-items-edit";
import { orderLinkMessageResponseSchema, type OrderLinkMessage } from "@shared/contracts/order-link-message";
import { confirmOrderReviewRequestSchema, confirmOrderReviewResponseSchema, orderReviewErrorSchema, orderReviewResponseSchema, type ConfirmOrderReviewRequest, type ConfirmOrderReviewResponse, type OrderReviewResponse } from "@shared/contracts/order-review";
import { undoMessageErrorSchema, undoMessageResponseSchema, type UndoMessageResponse } from "@shared/contracts/order-message-undo";
import { recordLinkActionRequestSchema, type RecordLinkActionRequest } from "@shared/contracts/order-link-actions";
import { orderInStoreHeader } from "@shared/contracts/order-in-store";
import { orderChatAdditionsHeader } from "@shared/contracts/order-chat-additions";
import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";
import { z } from "zod";
import { sameOptionalMoney, type Money } from "@shared/money";
import { discountLimitSchema, freeDeliveryLostDetails, orderDiscountsHeader, sellerDiscountLimitDetails, type DiscountLimitResponse } from "@shared/contracts/order-discounts";
import { createOrderSchema, listOrderAggregatesResponseSchema, listOrderAggregatesSchema, listOrdersResponseSchema, listOrdersSchema, orderAggregateSchema, orderApiErrorSchema,
  orderCatalogSchema, pickerCatalogSchema, variantPricesResponseSchema, changeOrderDeliveryRequestSchema, type ChangeOrderDeliveryRequest, registerPaymentResponseSchema, registerPaymentSchema, type CreateRatedOrderRequest, type CreateOrderRequest, type UpdateOrderShippingRequest, updateOrderShippingSchema, type ListOrderAggregatesRequest, type ListOrdersRequest, type RegisterPaymentRequest,
  rejectPaymentSchema, orderPaymentMethodsResponseSchema, type OrderPaymentMethodsResponse, type OrderAggregateResponse, type OrderApiError } from "@shared/contracts/orders";
import { err, ok } from "@shared/functional";
import { deliveryDispatchHeader } from "@shared/contracts/delivery-dispatch";
import { imageResponseSchema } from "@shared/contracts/images";
import { confirmWithWalletPaymentSchema, walletCandidatesResponseSchema } from "@shared/contracts/wallet-payments";
import { dispatchSenderResponseSchema } from "@shared/contracts/dispatch-sender";
import type { DispatchLabelSender } from "@shared/dispatch-label/types";
import type { Result } from "@shared/result";
import type { VariantPricing } from "@shared/volume-prices";
import { maxOrderLines } from "@shared/orders-edit";
import type { TransportError } from "@mobile/shared/application/transport-error";

import type { PaymentNames } from "@mobile/features/orders/application/load-order-detail";
import type { PickerPlace, PickerProduct } from "@mobile/features/orders/domain/variant-choice";
import type { OrderRequestError, WalletCandidate, ReviewRequestError, UndoRequestError } from "@mobile/features/orders/application/order-operations";

/** One product added from the order detail, with the id of its attempt. */
export type AddOrderItemInput = Omit<AddOrderItemRequest, "version">;
/** The final lines of the order and the items revision they were edited from. */
export type EditOrderItemsInput = Omit<EditOrderItemsRequest, "version">;
export type ConfirmOrderReviewInput = Omit<ConfirmOrderReviewRequest, "version">;
export type RecordLinkActionInput = Omit<RecordLinkActionRequest, "version">;

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
type Operation = "fulfillment" | "deliverFulfillment" | "delivery" | "checkout" | "list" | "mixed" | "get" | "aggregate" | "create" | "payment" | "void" | "catalog" | "shipping" | "sender" | "reject";

const statusByCode: Record<OrderApiError["code"], number> = {
  INVALID_INPUT: 400, UNSUPPORTED_MEDIA_TYPE: 415, PAYLOAD_TOO_LARGE: 413,
  INVALID_ORDER: 422, CURRENCY_MISMATCH: 422, VARIANT_NOT_FOUND: 404,
  INSUFFICIENT_STOCK: 409, ORDER_ALREADY_EXISTS: 409, ORDER_NOT_FOUND: 404, SERVICE_UNAVAILABLE: 503,
  INVALID_PAYMENT: 422, PAYMENT_CONFLICT: 409, PAYMENT_NOT_FOUND: 404, RECEIPT_NOT_FOUND: 422, INVALID_TRANSITION: 409, DELIVERY_LOCKED: 409,
  PAYMENT_REQUIRED: 409, STOCK_NOT_DEDUCTED: 409, ORDER_CANCELLED: 409, SUBDOMAIN_REQUIRED: 409, DELIVERY_UNAVAILABLE: 422,
  INTERNAL_ERROR: 500, DELIVERY_METHOD_DISABLED: 422, PAYMENT_METHOD_NOT_FOUND: 422,
  RATE_UNAVAILABLE: 422, TOTAL_CHANGED: 409, INVALID_DISTRICT: 422, INVALID_DELIVERY_RATE: 422, PAYMENT_EXCEEDS_BALANCE: 409, CUSTOMER_NOT_FOUND: 422,
  INVALID_DISCOUNT: 422, DISCOUNTS_COVER_PRODUCTS: 409, SELLER_DISCOUNT_LIMIT: 409, FREE_DELIVERY_LOST: 409,
  BRANCH_NOT_ALLOWED: 409, BRANCH_REQUIRED: 400,
};
function httpErrorSchema(codes: readonly OrderApiError["code"][], invalidInputStatus = 400) {
  return z.object({
    status: z.number(),
    body: orderApiErrorSchema.extend({
      code: z.enum(["INVALID_INPUT", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR", ...codes]),
    }),
  }).refine(({ status, body }) => (body.code !== "TOTAL_CHANGED" || body.currentPrice !== undefined) && status === (
    body.code === "INVALID_INPUT" ? invalidInputStatus : statusByCode[body.code]
  ));
}

/** The method of each payment by payment id, from the order's payment-methods response. */
const paymentNamesOf = (response: OrderPaymentMethodsResponse): PaymentNames =>
  new Map(response.payments.map(payment => [payment.paymentId, { kind: payment.kind, name: payment.paymentMethod?.name ?? null }]));

const walletUnavailableSchema = z.object({ code: z.literal("WALLET_PAYMENT_UNAVAILABLE") });
const commonErrorSchema = httpErrorSchema([]);
const getErrorSchema = httpErrorSchema(["ORDER_NOT_FOUND"]);
const errorSchemas = {
  checkout: httpErrorSchema(["ORDER_NOT_FOUND", "ORDER_CANCELLED", "SUBDOMAIN_REQUIRED"], 422),
  create: httpErrorSchema(["INVALID_ORDER", "CURRENCY_MISMATCH", "VARIANT_NOT_FOUND",
    "INSUFFICIENT_STOCK", "ORDER_ALREADY_EXISTS", "INVALID_PAYMENT", "PAYMENT_CONFLICT", "PAYMENT_REQUIRED", "PAYMENT_METHOD_NOT_FOUND",
    "INVALID_TRANSITION", "STOCK_NOT_DEDUCTED", "DELIVERY_UNAVAILABLE", "DELIVERY_METHOD_DISABLED",
    "RATE_UNAVAILABLE", "TOTAL_CHANGED", "INVALID_DISTRICT", "INVALID_DELIVERY_RATE", "PAYMENT_EXCEEDS_BALANCE",
    "INVALID_DISCOUNT", "DISCOUNTS_COVER_PRODUCTS", "SELLER_DISCOUNT_LIMIT", "BRANCH_NOT_ALLOWED", "BRANCH_REQUIRED", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE"]),
  payment: httpErrorSchema(["ORDER_NOT_FOUND", "INVALID_ORDER", "INVALID_PAYMENT", "CURRENCY_MISMATCH",
    "PAYMENT_CONFLICT", "PAYMENT_NOT_FOUND", "PAYMENT_METHOD_NOT_FOUND", "INVALID_TRANSITION", "ORDER_CANCELLED", "PAYMENT_EXCEEDS_BALANCE",
    "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE"]),
  void: httpErrorSchema(["ORDER_NOT_FOUND", "PAYMENT_NOT_FOUND", "PAYMENT_CONFLICT", "INVALID_TRANSITION", "INVALID_ORDER"]),
  reject: httpErrorSchema(["ORDER_NOT_FOUND", "PAYMENT_NOT_FOUND", "PAYMENT_CONFLICT", "INVALID_TRANSITION", "ORDER_CANCELLED",
    "INVALID_PAYMENT", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE"]),
  delivery: httpErrorSchema(["ORDER_NOT_FOUND", "INVALID_ORDER", "CURRENCY_MISMATCH", "ORDER_CANCELLED", "DELIVERY_LOCKED",
    "DELIVERY_METHOD_DISABLED", "DELIVERY_UNAVAILABLE",
    "RATE_UNAVAILABLE", "TOTAL_CHANGED", "INVALID_DISTRICT", "INVALID_DELIVERY_RATE", "FREE_DELIVERY_LOST",
    "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE"]),
  // Delivering deducts stock too (same schema, kept apart to name the operation).
  deliverFulfillment: httpErrorSchema(["ORDER_NOT_FOUND", "INVALID_ORDER", "INVALID_TRANSITION", "PAYMENT_REQUIRED", "STOCK_NOT_DEDUCTED", "INSUFFICIENT_STOCK", "ORDER_CANCELLED", "CURRENCY_MISMATCH"]),
  fulfillment: httpErrorSchema(["ORDER_NOT_FOUND", "INVALID_ORDER", "INVALID_TRANSITION", "PAYMENT_REQUIRED", "STOCK_NOT_DEDUCTED", "INSUFFICIENT_STOCK", "ORDER_CANCELLED", "CURRENCY_MISMATCH"]),
  shipping: httpErrorSchema(["ORDER_NOT_FOUND", "INVALID_ORDER", "INVALID_TRANSITION", "PAYMENT_REQUIRED", "STOCK_NOT_DEDUCTED", "INSUFFICIENT_STOCK", "ORDER_CANCELLED",
    "CURRENCY_MISMATCH", "UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE"]),
  get: getErrorSchema,
  aggregate: httpErrorSchema(["ORDER_NOT_FOUND"]),
  list: commonErrorSchema,
  mixed: commonErrorSchema,
  catalog: httpErrorSchema(["BRANCH_NOT_ALLOWED"]),
  sender: commonErrorSchema,
} satisfies Record<Operation, z.ZodType>;

const sellerDiscountLimitSchema = z.object(sellerDiscountLimitDetails);
const freeDeliveryLossSchema = z.object(freeDeliveryLostDetails);
/** The amounts core sends with a refusal because of the discounts. */
function discountDetails(code: string, body: unknown): Pick<OrderRequestError, "discountLimit" | "freeDeliveryLoss"> {
  if (code === "SELLER_DISCOUNT_LIMIT") { const parsed = sellerDiscountLimitSchema.safeParse(body); return parsed.success ? { discountLimit: parsed.data } : {}; }
  if (code === "FREE_DELIVERY_LOST") { const parsed = freeDeliveryLossSchema.safeParse(body); return parsed.success ? { freeDeliveryLoss: parsed.data } : {}; }
  return {};
}

function requestError(error: TransportError, operation: Operation): OrderRequestError {
  if (error.http) {
    const parsed = errorSchemas[operation].safeParse(error.http);
    if (parsed.success) {
      const { code, error: message, issues, currentPrice, balanceDue } = parsed.data.body;
      return { code, message, ...discountDetails(code, parsed.data.body), ...(issues ? { issues } : {}), ...(currentPrice ? { currentPrice } : {}), ...(code === "PAYMENT_EXCEEDS_BALANCE" && balanceDue ? { balanceDue } : {}) };
    }
    if (error.code === "API_ERROR" || orderApiErrorSchema.safeParse(error.http.body).success) {
      return { code: "INVALID_RESPONSE", message: "Unexpected order error" };
    }
  }
  return { code: error.code, message: error.message };
}

const itemsEditStatus = { ORDER_CHANGED: 409, DELIVERY_LOCKED: 409, ORDER_CANCELLED: 409, VARIANT_NOT_FOUND: 422, INVALID_INPUT: 400,
  INVALID_DISCOUNT: 422, DISCOUNTS_COVER_PRODUCTS: 409, SELLER_DISCOUNT_LIMIT: 409, FREE_DELIVERY_LOST: 409 } as const;

/** The refusals of `PATCH items` keep their own codes; anything else reads like any order error. */
function itemsEditError(error: TransportError): OrderRequestError {
  const known = error.http ? editOrderItemsErrorSchema.safeParse(error.http.body) : null;
  if (known?.success && error.http?.status === itemsEditStatus[known.data.code])
    return { code: known.data.code, message: known.data.error, ...discountDetails(known.data.code, known.data), ...(known.data.code === "VARIANT_NOT_FOUND" ? { variantId: known.data.variantId } : {}) };
  return requestError(error, "aggregate");
}

const reviewStatus = { REVIEW_OUTDATED: 409, ORDER_CHANGED: 409, DELIVERY_LOCKED: 409, ORDER_CANCELLED: 409, LAST_ITEM: 422, VARIANT_NOT_FOUND: 422, INVALID_INPUT: 400,
  INVALID_DISCOUNT: 422, DISCOUNTS_COVER_PRODUCTS: 409, SELLER_DISCOUNT_LIMIT: 409, FREE_DELIVERY_LOST: 409 } as const;

/** The refusals of a review confirmation keep their own codes and payloads; anything else reads like any order error. */
function reviewError(error: TransportError): ReviewRequestError {
  const known = error.http ? orderReviewErrorSchema.safeParse(error.http.body) : null;
  if (known?.success && error.http?.status === reviewStatus[known.data.code]) {
    const refusal = known.data;
    return { code: refusal.code, message: refusal.error, ...discountDetails(refusal.code, refusal),
      ...(refusal.code === "REVIEW_OUTDATED" ? { affectedItemIds: refusal.affectedItemIds, newPoints: refusal.newPoints } : {}),
      ...(refusal.code === "VARIANT_NOT_FOUND" ? { variantId: refusal.variantId } : {}) };
  }
  return requestError(error, "aggregate");
}

function undoError(error: TransportError): UndoRequestError {
  const known = error.http ? undoMessageErrorSchema.safeParse(error.http.body) : null;
  if (known?.success && error.http?.status === 409)
    return { code: "UNDO_REFUSED", message: known.data.error, reason: known.data.reason, ...(known.data.variantId ? { variantId: known.data.variantId } : {}) };
  return requestError(error, "aggregate");
}

function response<T extends z.ZodType>(raw: Result<unknown, TransportError>, schema: T, operation: Operation): Result<z.infer<T>, OrderRequestError> {
  if (!raw.success) return err(requestError(raw.error, operation));
  const parsed = schema.safeParse(raw.data);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Invalid order response" });
}

function cancellationError(error: TransportError): CancellationRequestError {
  if (error.http?.status === 401) return { code: "UNAUTHENTICATED", message: error.message };
  // A refusal by role or by a switched-off access is not a lost session.
  if (error.code === "PERMISSION_DENIED" || error.code === "ACCESS_DEACTIVATED" || error.code === "FEATURE_OFF") return { code: error.code, message: error.message };
  if (error.http?.status === 403) return { code: "UNAUTHENTICATED", message: error.message };
  if (error.http) {
    const parsed = cancelOrderErrorSchema.safeParse(error.http.body);
    if (parsed.success && error.http.status === statusByCode[parsed.data.code]) {
      return { code: parsed.data.code === "INTERNAL_ERROR" ? "SERVER_ERROR" : parsed.data.code, message: parsed.data.error };
    }
    if (error.code === "API_ERROR" || orderApiErrorSchema.safeParse(error.http.body).success)
      return { code: "INVALID_RESPONSE", message: "Incompatible cancellation error" };
  }
  switch (error.code) {
    case "UNAUTHENTICATED": case "COMPANY_REQUIRED": case "INVALID_COMPANY": case "OPERATION_CANCELLED": case "SECURE_STORAGE_ERROR":
    case "NETWORK_ERROR": case "RATE_LIMITED": case "SERVICE_UNAVAILABLE": case "SERVER_ERROR": case "INVALID_RESPONSE":
      return { code: error.code, message: error.message };
    default: return { code: "INVALID_RESPONSE", message: "Unknown cancellation error" };
  }
}

function cancellationProjection(order: OrderAggregateResponse): Result<CancellationOrderState, CancellationRequestError> {
  if (order.cancelled || order.status === "cancelled") {
    const parsed = cancelOrderResponseSchema.safeParse(order);
    return parsed.success ? ok({ id: parsed.data.id, status: parsed.data.status, cancelled: parsed.data.cancelled,
      deliveryStatus: parsed.data.deliveryStatus, stockDeducted: parsed.data.stockDeducted, deliveredAt: parsed.data.deliveredAt, completedAt: parsed.data.completedAt })
      : err({ code: "INVALID_RESPONSE", message: "Invalid cancelled state" });
  }
  if (order.deliveryStatus === "pending") return order.status === "active"
    ? ok({ id: order.id, status: "active", cancelled: false, deliveryStatus: "pending" })
    : err({ code: "INVALID_RESPONSE", message: "Invalid pending order state" });
  return ok({ id: order.id, status: order.status, cancelled: false, deliveryStatus: order.deliveryStatus });
}

export function createOrderApi(send: Request) {
  // Says that this app reads discounts, dispatch days, the in-store mark, the chat additions and who delivered or shipped: without them core answers the shapes of the apps before them.
  const request: Request = (path, init) => send(path, { ...init, headers: { ...init?.headers as Record<string, string> | undefined, [orderDiscountsHeader]: "1", [deliveryDispatchHeader]: "1", [orderInStoreHeader]: "1", [orderChatAdditionsHeader]: "1", [orderFulfillmentAuthorsHeader]: "1" } });
  const fulfill = async (orderId: string, operation: "ship" | "deliver"): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
    if (!z.uuid().safeParse(orderId).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
    const result = response(await request(`/api/orders/${orderId}/${operation}`, { method: "POST" }), orderAggregateSchema, operation === "ship" ? "fulfillment" : "deliverFulfillment");
    return result.success && (result.data.id !== orderId || result.data.deliveryStatus !== (operation === "ship" ? "shipped" : "delivered"))
      ? err({ code: "INVALID_RESPONSE", message: "Unexpected order fulfillment" }) : result;
  };
  return {
    cancel: async (orderId: string): Promise<Result<CancelledOrderState, CancellationRequestError>> => {
      if (!cancelOrderParamsSchema.safeParse({ id: orderId }).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      const raw = await request(`/api/orders/${orderId}/cancel`, { method: "POST" });
      if (!raw.success) return err(cancellationError(raw.error));
      const parsed = cancelOrderResponseSchema.safeParse(raw.data);
      if (!parsed.success || parsed.data.id !== orderId) return err({ code: "INVALID_RESPONSE", message: "Invalid cancellation response" });
      return ok({ id: parsed.data.id, status: parsed.data.status, cancelled: parsed.data.cancelled,
        deliveryStatus: parsed.data.deliveryStatus, stockDeducted: parsed.data.stockDeducted, deliveredAt: parsed.data.deliveredAt, completedAt: parsed.data.completedAt });
    },
    readCancellationState: async (orderId: string): Promise<Result<CancellationOrderState, CancellationRequestError>> => {
      if (!cancelOrderParamsSchema.safeParse({ id: orderId }).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      const raw = await request(`/api/orders/${orderId}/aggregate`);
      if (!raw.success) return err(cancellationError(raw.error));
      const parsed = orderAggregateSchema.safeParse(raw.data);
      return parsed.success && parsed.data.id === orderId ? cancellationProjection(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Invalid order state" });
    },
    ship: (orderId: string) => fulfill(orderId, "ship"),
    deliver: (orderId: string) => fulfill(orderId, "deliver"),
    discountLimit: async (): Promise<Result<DiscountLimitResponse, OrderRequestError>> =>
      response(await request("/api/orders/discount-limit"), discountLimitSchema, "catalog"),
    setDelivery: async (orderId: string, input: ChangeOrderDeliveryRequest): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      const parsed = changeOrderDeliveryRequestSchema.safeParse(input);
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid delivery request" });
      const result = response(await request(`/api/orders/${orderId}/delivery`, { method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data) }), orderAggregateSchema, "delivery");
      if (!result.success) return result;
      const assigned = result.data.delivery;
      const invalid = () => err({ code: "INVALID_RESPONSE" as const, message: "Unexpected assigned order delivery" });
      const day = parsed.data.scheduledDispatchDate;
      if (result.data.id !== orderId || (day !== undefined && result.data.scheduledDispatchDate !== day)) return invalid();
      // Only the day: the delivery stays as it was, also when there is none.
      if (!("delivery" in parsed.data) && !("amendment" in parsed.data)) return result;
      if ("amendment" in parsed.data) return assigned?.method === parsed.data.amendment.method && assigned.recipient.name === parsed.data.amendment.recipient.name
        && assigned.recipient.phone === parsed.data.amendment.recipient.phone ? result : invalid();
      if (!assigned || assigned.method !== parsed.data.delivery.method) return invalid();
      const expected = parsed.data.expectedPrice;
      const sameAsExpected = (price: Money | null) => sameOptionalMoney(price, expected);
      // The price is the cost; a rate paid at destination is not charged by the business.
      const paidAtDestination = "pricing" in assigned && assigned.pricing.deliveryPayment === "at_destination";
      // The fee is checked as core computes it: what the order collects is the fee amount when prepaid, zero otherwise.
      const fee = "pricing" in assigned ? assigned.pricing.extraFee : null;
      const expectedFeeCharge = estimatedExtraFeeCharge(fee, result.data.total.currency);
      if (result.data.extraFeeCharge.currency !== expectedFeeCharge.currency || result.data.extraFeeCharge.amount !== expectedFeeCharge.amount) return invalid();
      const given = !!result.data.discounts?.freeDelivery;
      if (!sameAsExpected(result.data.deliveryCost) || (given || paidAtDestination || expected === null ? result.data.deliveryCharge.amount !== 0 : !sameAsExpected(result.data.deliveryCharge))) return invalid();
      const selected = parsed.data.delivery;
      if (selected.method === "store") {
        if (!("settingsVersion" in assigned)) return invalid();
      } else if (!("pricing" in assigned) || assigned.pricing.rateId !== selected.rateId ||
        assigned.destination.districtCode !== (selected.method === "home" ? selected.destination.districtCode : selected.districtCode) ||
        (selected.method === "agency" && !(assigned.method === "agency" && assigned.agency.id === selected.agencyId))) return invalid();
      return result;

    },
    enableCheckout: async (orderId: string): Promise<Result<Readonly<{ url: string }>, OrderRequestError>> => {
      if (!z.uuid().safeParse(orderId).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      return response(await request(`/api/orders/${orderId}/checkout-link`, { method: "POST" }), checkoutLinkSchema, "checkout");
    },
    receiptUrl: async (imageId: string): Promise<Result<string, OrderRequestError>> => {
      if (!z.uuid().safeParse(imageId).success) return err({ code: "INVALID_INPUT", message: "Invalid receipt ID" });
      const raw = await request(`/api/images/${imageId}`);
      if (!raw.success) return raw;
      const parsed = imageResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data.url) : err({ code: "INVALID_RESPONSE", message: "Invalid receipt URL" });
    },
    voidPayment: async (orderId: string, paymentId: string): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(paymentId).success)
        return err({ code: "INVALID_INPUT", message: "Invalid payment ID" });
      return response(await request(`/api/orders/${orderId}/payments/${paymentId}/void`, { method: "POST" }), orderAggregateSchema, "void");
    },
    rejectPayment: async (orderId: string, paymentId: string, reason: string | null): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      const parsed = rejectPaymentSchema.safeParse({ reason });
      if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(paymentId).success || !parsed.success)
        return err({ code: "INVALID_INPUT", message: "Invalid rejection request" });
      return response(await request(`/api/orders/${orderId}/payments/${paymentId}/reject`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data) }), orderAggregateSchema, "reject");
    },
    listWalletCandidates: async (orderId: string, paymentId: string): Promise<Result<readonly WalletCandidate[], OrderRequestError>> => {
      if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(paymentId).success) return err({ code: "INVALID_INPUT", message: "Invalid payment ID" });
      const result = response(await request(`/api/orders/${orderId}/payments/${paymentId}/wallet-candidates`), walletCandidatesResponseSchema, "aggregate");
      return result.success ? ok(result.data.candidates.map(({ id, provider, amount, senderName, code, occurredAt }): WalletCandidate => ({ id, provider, amount, senderName, code, occurredAt }))) : result;
    },
    /** Confirms a report with a read payment. Core answers 409 WALLET_PAYMENT_UNAVAILABLE when it was used or expired; that code is not an order code, so it is read here. */
    confirmWithWalletPayment: async (orderId: string, paymentId: string, walletPaymentId: string): Promise<Result<z.infer<typeof registerPaymentResponseSchema>, OrderRequestError>> => {
      const parsed = confirmWithWalletPaymentSchema.safeParse({ walletPaymentId });
      if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(paymentId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid read payment" });
      const raw = await request(`/api/orders/${orderId}/payments/${paymentId}/wallet-match`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      if (!raw.success && raw.error.http?.status === 409 && walletUnavailableSchema.safeParse(raw.error.http.body).success)
        return err({ code: "WALLET_PAYMENT_UNAVAILABLE", message: "The read payment is used or expired" });
      return response(raw, registerPaymentResponseSchema, "payment");
    },
    registerPayment: async (orderId: string, input: RegisterPaymentRequest): Promise<Result<z.infer<typeof registerPaymentResponseSchema>, OrderRequestError>> => {
      const parsed = registerPaymentSchema.safeParse(input);
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid payment request" });
      return response(await request(`/api/orders/${orderId}/payments`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data) }), registerPaymentResponseSchema, "payment");
    },
    updateShipping: async (orderId: string, input: UpdateOrderShippingRequest): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      const parsed = updateOrderShippingSchema.safeParse(input);
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid shipping request" });
      const result = response(await request(`/api/orders/${orderId}/shipping`, { method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data) }), orderAggregateSchema, "shipping");
      return result.success && result.data.id !== orderId ? err({ code: "INVALID_RESPONSE", message: "Unexpected order shipping" }) : result;
    },
    /** Effective sender of the company's dispatch labels; the server already applies the company-name fallback. */
    getDispatchSender: async (): Promise<Result<DispatchLabelSender, OrderRequestError>> => {
      const result = response(await request("/api/company/dispatch-sender"), dispatchSenderResponseSchema, "sender");
      return result.success ? ok({ name: result.data.effective.name, phone: result.data.effective.phone }) : result;
    },
    listAggregates: async (input: ListOrderAggregatesRequest): Promise<Result<z.infer<typeof listOrderAggregatesResponseSchema>, OrderRequestError>> => {
      // The schema reads the branches as the query writes them, comma separated.
      const parsed = listOrderAggregatesSchema.safeParse({ ...input, branchIds: input.branchIds?.join(",") });
      if (!parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid order filters" });
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(parsed.data)) if (value !== undefined) query.set(key, String(value));
      return response(await request(`/api/orders/mixed?${query}`), listOrderAggregatesResponseSchema, "mixed");
    },
    getAggregate: async (id: OrderAggregateResponse["id"]): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      if (!z.uuid().safeParse(id).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      return response(await request(`/api/orders/${id}/aggregate`), orderAggregateSchema, "aggregate");
    },
    /** The real kind and method name of each confirmed or voided payment, outside the strict aggregate older apps parse. */
    getPaymentMethods: async (id: OrderAggregateResponse["id"]): Promise<Result<PaymentNames, OrderRequestError>> => {
      if (!z.uuid().safeParse(id).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      const names = await response(await request(`/api/orders/${id}/payment-methods`), orderPaymentMethodsResponseSchema, "aggregate");
      return names.success ? ok(paymentNamesOf(names.data)) : names;
    },
    /** The customer the order is tied to now, with its current data; null when it has none. Asked only for orders that have a buyer. */
    getOrderCustomer: async (id: OrderAggregateResponse["id"]) => {
      if (!z.uuid().safeParse(id).success) return err({ code: "INVALID_INPUT" as const, message: "Invalid order ID" });
      return response(await request(`/api/orders/${id}/customer`), orderCustomerResponseSchema, "aggregate");
    },
    editOrderItems: async (orderId: string, input: EditOrderItemsInput): Promise<Result<EditOrderItemsResponse, OrderRequestError>> => {
      const parsed = editOrderItemsRequestSchema.safeParse({ version: 1, ...input });
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid items edit" });
      const raw = await request(`/api/orders/${orderId}/items`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      if (!raw.success) return err(itemsEditError(raw.error));
      const body = editOrderItemsResponseSchema.safeParse(raw.data);
      return body.success && body.data.order.id === orderId ? ok(body.data) : err({ code: "INVALID_RESPONSE", message: "Invalid items edit response" });
    },
    loadOrderReview: async (orderId: string, options: Readonly<{ allRows?: boolean }> = {}): Promise<Result<OrderReviewResponse, OrderRequestError>> => {
      if (!z.uuid().safeParse(orderId).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      return response(await request(`/api/orders/${orderId}/review${options.allRows ? "?rows=all" : ""}`), orderReviewResponseSchema, "aggregate");
    },
    confirmOrderReview: async (orderId: string, input: ConfirmOrderReviewInput): Promise<Result<ConfirmOrderReviewResponse, ReviewRequestError>> => {
      const parsed = confirmOrderReviewRequestSchema.safeParse({ version: 1, ...input });
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid review confirmation" });
      const raw = await request(`/api/orders/${orderId}/reviews`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      if (!raw.success) return err(reviewError(raw.error));
      const body = confirmOrderReviewResponseSchema.safeParse(raw.data);
      return body.success && body.data.order.id === orderId && body.data.review.id === input.id ? ok(body.data) : err({ code: "INVALID_RESPONSE", message: "Invalid review response" });
    },
    undoMessage: async (orderId: string, messageId: string): Promise<Result<UndoMessageResponse, UndoRequestError>> => {
      if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(messageId).success) return err({ code: "INVALID_INPUT", message: "Invalid message" });
      const raw = await request(`/api/orders/${orderId}/messages/${messageId}/undo`, { method: "POST" });
      if (!raw.success) return err(undoError(raw.error));
      const body = undoMessageResponseSchema.safeParse(raw.data);
      return body.success && body.data.order.id === orderId ? ok(body.data) : err({ code: "INVALID_RESPONSE", message: "Invalid undo response" });
    },
    recordLinkAction: async (orderId: string, input: RecordLinkActionInput): Promise<Result<void, OrderRequestError>> => {
      const parsed = recordLinkActionRequestSchema.safeParse({ version: 1, ...input });
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid link action" });
      const raw = await request(`/api/orders/${orderId}/link-actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      return raw.success ? ok(undefined) : err(requestError(raw.error, "aggregate"));
    },
    /** The link message of the order. The errors keep their HTTP answer: the chat only tells them apart from a read one. */
    loadLinkMessage: async (orderId: string): Promise<Result<OrderLinkMessage, TransportError>> => {
      if (!z.uuid().safeParse(orderId).success) return err({ code: "API_ERROR", message: "Invalid order ID" });
      const raw = await request(`/api/orders/${orderId}/link-message`);
      if (!raw.success) return raw;
      const parsed = orderLinkMessageResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data.message) : err({ code: "INVALID_RESPONSE", message: "Invalid link message response" });
    },
    /** As `recordLinkAction`, keeping the HTTP answer: the queue of taken links decides by it whether to try again. */
    recordTakenLink: async (orderId: string, input: RecordLinkActionInput): Promise<Result<void, TransportError>> => {
      const parsed = recordLinkActionRequestSchema.safeParse({ version: 1, ...input });
      // It can never succeed, as a 400 of core.
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "API_ERROR", message: "Invalid link action", http: { status: 400, body: null } });
      const raw = await request(`/api/orders/${orderId}/link-actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      return raw.success ? ok(undefined) : raw;
    },
    list: async (input: ListOrdersRequest): Promise<Result<z.infer<typeof listOrdersResponseSchema>, OrderRequestError>> => {
      const parsed = listOrdersSchema.safeParse(input);
      if (!parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid order filters" });
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(parsed.data)) if (value !== undefined) query.set(key, String(value));
      return response(await request(`/api/orders?${query}`), listOrdersResponseSchema, "list");
    },
    get: async (id: OrderAggregateResponse["id"]): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      if (!z.uuid().safeParse(id).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      return response(await request(`/api/orders/${id}/aggregate`), orderAggregateSchema, "get");
    },
    create: async (input: OrderSubmission | CreateOrderRequest | CreateRatedOrderRequest): Promise<Result<OrderAggregateResponse, OrderRequestError>> => {
      const parsed = createOrderSchema.safeParse(input);
      if (!parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid order request" });
      return response(await request("/api/orders", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data) }), orderAggregateSchema, "create");
    },
    findCatalog: async (variantIds: readonly string[], branchId?: string): Promise<Result<z.infer<typeof orderCatalogSchema>, OrderRequestError>> => {
      if (!z.array(z.uuid()).min(1).refine(values => new Set(values).size === values.length).safeParse(variantIds).success)
        return err({ code: "INVALID_INPUT", message: "Invalid catalog variant IDs" });
      return response(await request(`/api/orders/catalog?${new URLSearchParams({ variantIds: variantIds.join(","), ...(branchId ? { branchId } : {}) })}`), orderCatalogSchema, "catalog");
    },
    /** What the variants cost now (any status), for the estimates of the edit screens. Variants the company does not have are absent. */
    findVariantPrices: async (variantIds: readonly string[]): Promise<Result<ReadonlyMap<string, VariantPricing>, OrderRequestError>> => {
      if (!z.array(z.uuid()).min(1).max(maxOrderLines).refine(values => new Set(values).size === values.length).safeParse(variantIds).success)
        return err({ code: "INVALID_INPUT", message: "Invalid variant IDs" });
      const found = await response(await request(`/api/orders/variant-prices?${new URLSearchParams({ variantIds: variantIds.join(",") })}`), variantPricesResponseSchema, "catalog");
      return found.success ? ok(new Map(found.data.map(({ variantId, salePrice, volumePrices }) => [variantId, { salePrice, volumePrices }]))) : found;
    },
    /** The picker of the app: offered products with their photo and the stock of the place. */
    searchPickerCatalog: async (search: string, place: PickerPlace): Promise<Result<readonly PickerProduct[], OrderRequestError>> =>
      response(await request(`/api/orders/catalog?${new URLSearchParams({ view: "picker", search, ..."orderId" in place ? { orderId: place.orderId } : { newChatOrder: "true" } })}`), pickerCatalogSchema, "catalog"),
    addOrderItem: async (orderId: string, input: AddOrderItemInput): Promise<Result<EditOrderItemsResponse, OrderRequestError>> => {
      const parsed = addOrderItemRequestSchema.safeParse({ version: 1, ...input });
      if (!z.uuid().safeParse(orderId).success || !parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid addition" });
      const raw = await request(`/api/orders/${orderId}/items`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      if (!raw.success) return err(itemsEditError(raw.error));
      const saved = editOrderItemsResponseSchema.safeParse(raw.data);
      return saved.success && saved.data.order.id === orderId ? ok(saved.data) : err({ code: "INVALID_RESPONSE", message: "Unexpected saved order" });
    },
    /** The photo of each variant of the order; a variant without one is absent. */
    itemPhotos: async (orderId: string): Promise<Result<ReadonlyMap<string, string>, OrderRequestError>> => {
      if (!z.uuid().safeParse(orderId).success) return err({ code: "INVALID_INPUT", message: "Invalid order ID" });
      const found = response(await request(`/api/orders/${orderId}/item-photos`), orderItemPhotosResponseSchema, "aggregate");
      return found.success ? ok(new Map(found.data.photos.map(({ variantId, url }) => [variantId, url]))) : found;
    },
    searchCatalog: async (search: string, branchId?: string): Promise<Result<z.infer<typeof orderCatalogSchema>, OrderRequestError>> =>
      response(await request(`/api/orders/catalog?${new URLSearchParams({ search, ...(branchId ? { branchId } : {}) })}`), orderCatalogSchema, "catalog"),
  };
}
