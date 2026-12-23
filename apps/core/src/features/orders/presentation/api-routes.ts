import { checkoutLinkSchema } from "@shared/contracts/order-checkout";
import { log, bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import { orderCustomerResponseSchema } from "@shared/contracts/customers";
import { cancelOrderResponseSchema, createOrderSchema, updateOrderDeliveryRequestSchema, orderApiErrorSchema, type OrderCustomerInputJson, pendingOrderSchema, listOrderAggregatesSchema, listOrdersSchema, orderCatalogSchema, variantPricesQuerySchema, variantPricesResponseSchema, registerPaymentResponseSchema, registerPaymentSchema, rejectPaymentSchema, updateOrderShippingSchema, type OrderSelectionRequest } from "@shared/contracts/orders";
import { confirmWithWalletPaymentSchema, walletCandidatesResponseSchema } from "@shared/contracts/wallet-payments";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { orders, createConfiguredOrder } from "@core/src/features/orders/composition";
import { toLegacyOrderJson, toOrderAggregateJson, toOrderAggregateListJson, toOrderListJson } from "@core/src/features/orders/presentation/order-json";
import type { CreateOrderInput, OrderAccess } from "@core/src/features/orders/application/create-order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { withSendUrl } from "@core/src/features/orders/presentation/checkout-link-json";
import { checkoutLinkOf, type CheckoutLinkState } from "@core/src/features/orders/application/checkout-url";
import { parseScheduledDispatchFilter } from "@core/src/features/orders/application/list-order-aggregates";
import type { DispatchDate } from "@shared/dispatch-date";
import type { Money } from "@shared/money";
import type { RatedSetDeliveryInput } from "@core/src/features/orders/application/set-delivery";
import type { RegisterPaymentInput } from "@core/src/features/orders/application/register-payment";
import { toOrderCustomerInput } from "@core/src/features/orders/presentation/order-customer-input";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WalletPaymentId } from "@core/src/features/orders/domain/payment";
import { toPaymentChoice } from "@core/src/features/orders/presentation/payment-choice";
import { toOrderPaymentMethodsJson } from "@core/src/features/orders/presentation/order-payment-methods-json";

const maxCatalogVariantIds = 100;
const searchSchema = z.strictObject({ search: z.string().trim().max(100).default(""), inStock: z.literal("true").optional() });
const catalogQuerySchema = z.union([searchSchema, z.strictObject({ variantIds: z.string().transform(value => value.split(","))
  .pipe(z.array(z.uuid()).min(1).max(maxCatalogVariantIds).refine(values => new Set(values).size === values.length)) })]);


function queryFrom(request: Request, response: Response): Record<string, string> | null {
  const params = new URL(request.originalUrl, "http://localhost").searchParams;
  const query: Record<string, string> = {};
  for (const key of params.keys()) {
    if (params.getAll(key).length !== 1) {
      apiError(response, 400, "INVALID_INPUT", "Duplicate query parameter", [{ field: key, reason: "DUPLICATE_FIELD" }]);
      return null;
    }
    query[key] = params.get(key)!;
  }
  return query;
}

function operationError(response: Response, error: { code: string; variantId?: string; item?: number; currentPrice?: Money; balanceDue?: Money }) {
  const issues = error.variantId || error.item !== undefined ? [{ field: "items", reason: error.code,
    ...(error.variantId ? { variantId: error.variantId } : {}), ...(error.item !== undefined ? { index: error.item } : {}) }] : undefined;
  switch (error.code) {
    case "INVALID_ORDER": return apiError(response, 422, "INVALID_ORDER", "Invalid order", issues);
    case "CURRENCY_MISMATCH": return apiError(response, 422, "CURRENCY_MISMATCH", "Currency mismatch", issues);
    case "VARIANT_NOT_FOUND": return apiError(response, 404, "VARIANT_NOT_FOUND", "Variant not found", issues);
    case "CUSTOMER_NOT_FOUND": return apiError(response, 422, "CUSTOMER_NOT_FOUND", "Customer not found");
    case "PAYMENT_METHOD_NOT_FOUND": return apiError(response, 422, "PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
    case "INSUFFICIENT_STOCK": return apiError(response, 409, "INSUFFICIENT_STOCK", "Insufficient stock", issues);
    case "ORDER_ALREADY_EXISTS": return apiError(response, 409, "ORDER_ALREADY_EXISTS", "Order already exists");
    case "ORDER_NOT_FOUND": return apiError(response, 404, "ORDER_NOT_FOUND", "Order not found");
    case "INVALID_PAYMENT": return apiError(response, 422, "INVALID_PAYMENT", "Invalid payment");
    case "PAYMENT_CONFLICT": return apiError(response, 409, "PAYMENT_CONFLICT", "Payment ID conflict");
    case "PAYMENT_NOT_FOUND": return apiError(response, 404, "PAYMENT_NOT_FOUND", "Payment not found");
    case "WALLET_PAYMENT_UNAVAILABLE": return apiError(response, 409, "WALLET_PAYMENT_UNAVAILABLE", "The read payment is used or expired");
    case "RECEIPT_NOT_FOUND": return apiError(response, 422, "RECEIPT_NOT_FOUND", "Receipt not found");
    case "INVALID_TRANSITION": return apiError(response, 409, "INVALID_TRANSITION", "Invalid order transition");
    case "DELIVERY_LOCKED": return apiError(response, 409, "DELIVERY_LOCKED", "Delivery is locked");
    case "PAYMENT_REQUIRED": return apiError(response, 409, "PAYMENT_REQUIRED", "Payment is required");
    case "STOCK_NOT_DEDUCTED": return apiError(response, 409, "STOCK_NOT_DEDUCTED", "Stock is not deducted");
    case "ORDER_CANCELLED": return apiError(response, 409, "ORDER_CANCELLED", "Order is cancelled");
    case "DELIVERY_UNAVAILABLE": return apiError(response, 422, "DELIVERY_UNAVAILABLE", "Delivery is unavailable");
    case "DELIVERY_METHOD_DISABLED": return apiError(response, 422, "DELIVERY_METHOD_DISABLED", "Delivery method is disabled");
    case "RATE_UNAVAILABLE": return apiError(response, 422, "RATE_UNAVAILABLE", "Selected delivery rate is unavailable");
    case "INVALID_DISTRICT": return apiError(response, 422, "INVALID_DISTRICT", "Select a valid district");
    case "INVALID_DELIVERY_RATE": return apiError(response, 422, "INVALID_DELIVERY_RATE", "Invalid delivery rate");
    case "TOTAL_CHANGED": return response.status(409).json(orderApiErrorSchema.parse({ code: "TOTAL_CHANGED", error: "Review delivery price", currentPrice: error.currentPrice }));
    case "PAYMENT_EXCEEDS_BALANCE": return response.status(409).json(orderApiErrorSchema.parse({ code: "PAYMENT_EXCEEDS_BALANCE", error: "Payment exceeds the pending balance", balanceDue: error.balanceDue }));
    case "SERVICE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    case "INTERNAL_ERROR": return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    case "INVALID_STORED_DATA": return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    default:
      log.error({ event: "unexpected_order_error", err: error }, "unexpected_order_error");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

function unexpected(response: Response, error: unknown, context?: Readonly<{ operation: string; orderId: string; userId: string }>) {
  log.error({ event: "order_api_operation_failed", ...(context ? { operation: context.operation, orderId: context.orderId, userId: context.userId } : {}), err: error }, "order_api_operation_failed");
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}

/** Answers an order with its `stockDue`: only due orders cost a stock read. */
async function sendOrder(response: Response, order: OrderAggregate, options: Readonly<{ status?: number; parse?: (json: ReturnType<typeof toOrderAggregateJson>) => unknown; checkoutLink?: CheckoutLinkState }> = {}) {
  const described = await orders.describeStockDue([order]);
  if (!described.success) return operationError(response, described.error);
  const link = options.checkoutLink;
  const json = { ...toOrderAggregateJson(order, described.data.get(order.id) ?? null), ...(link && link.kind !== "unknown" ? { checkoutLink: link } : {}) };
  return response.status(options.status ?? 200).json(options.parse ? options.parse(json) : json);
}

export const orderRoutes = express.Router();
const orderContext = (response: Response<unknown, PrivateLocals>): OrderAccess => ({
  companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId,
});
const orderId = (value: string | undefined) => z.uuid().safeParse(value);
/** These routes serve the installed app; the web «Nueva venta» creates its orders through its own action. */
function toCreateOrderInput(value: OrderSelectionRequest & Readonly<{ scheduledDispatchDate?: string; customer?: OrderCustomerInputJson }>): CreateOrderInput {
  const [first, ...rest] = value.items;
  if (!first) throw new Error("Validated order has no items");
  const item = (selection: typeof first) => ({ variantId: selection.variantId as VariantId, quantity: selection.quantity as PositiveInteger });
  return { id: value.id as OrderId, scheduledDispatchDate: value.scheduledDispatchDate as DispatchDate | undefined, source: "installed_app",
    ...value.customer ? { customer: toOrderCustomerInput(value.customer) } : {}, items: [item(first), ...rest.map(item)] };
}

orderRoutes.get("/", requireApiPermission("orders.view"), async (request, response) => {
  const query = queryFrom(request, response);
  if (!query) return;
  const parsed = listOrdersSchema.safeParse(query);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order filters");
  const { page, customer, completedFrom, completedBefore } = parsed.data;
  try {
    const result = await orders.list({ page,
      customer: { kind: customer },
      ...(completedFrom ? { completedFrom: new Date(completedFrom) } : {}),
      ...(completedBefore ? { completedBefore: new Date(completedBefore) } : {}),
    });
    return result.success ? response.json(toOrderListJson(result.data)) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/mixed", requireApiPermission("orders.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const query = queryFrom(request, response);
  if (!query) return;
  const parsed = listOrderAggregatesSchema.safeParse(query);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order filters");
  const { page, customer, createdFrom, createdBefore, search, view, deliveryStatus, courierId, shippedFrom, shippedBefore } = parsed.data;
  const scheduled = parseScheduledDispatchFilter({ scheduledFrom: parsed.data.scheduledFrom as DispatchDate | undefined,
    scheduledThrough: parsed.data.scheduledThrough as DispatchDate | undefined, unscheduled: parsed.data.unscheduled });
  if (!scheduled.success || (shippedFrom && shippedBefore && new Date(shippedFrom) >= new Date(shippedBefore))) return apiError(response, 400, "INVALID_INPUT", "Invalid order filters");
  try {
    const result = await orders.listAggregates({ page, search, view, deliveryStatus, courierId, scheduled: scheduled.data,
      ...(shippedFrom ? { shippedFrom: new Date(shippedFrom) } : {}),
      ...(shippedBefore ? { shippedBefore: new Date(shippedBefore) } : {}),
      customer: { kind: customer },
      ...(createdFrom ? { createdFrom: new Date(createdFrom) } : {}),
      ...(createdBefore ? { createdBefore: new Date(createdBefore) } : {}),
    }, orderContext(response));
    return result.success ? response.json(toOrderAggregateListJson(result.data)) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/catalog", requireApiPermission("orders.view"), async (request, response) => {
  const query = queryFrom(request, response);
  if (!query) return;
  const parsed = catalogQuerySchema.safeParse(query);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid search");
  try {
    const result = await orders.searchProducts("search" in parsed.data ? parsed.data.search : "", "variantIds" in parsed.data ? parsed.data.variantIds : undefined,
      { inStock: "inStock" in parsed.data && parsed.data.inStock === "true" });
    return result.success ? response.json(orderCatalogSchema.parse(result.data)) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/variant-prices", requireApiPermission("orders.view"), async (request, response) => {
  const query = queryFrom(request, response);
  if (!query) return;
  const parsed = variantPricesQuerySchema.safeParse(query);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid variant ids");
  try {
    const result = await orders.findVariantPricing(parsed.data.variantIds as VariantId[]);
    if (!result.success) return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    return response.json(variantPricesResponseSchema.parse([...result.data].map(([variantId, pricing]) => ({ variantId, salePrice: pricing.salePrice, volumePrices: pricing.volumePrices }))));
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/:id", requireApiPermission("orders.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsed = z.uuid().safeParse(request.params.id);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order ID");
  try {
    const result = await orders.getAggregate(parsed.data as OrderId, orderContext(response));
    if (!result.success) return operationError(response, result.error);
    return result.data.completedAt && result.data.deliveryStatus === "delivered"
      ? response.json(toLegacyOrderJson(result.data)) : apiError(response, 404, "ORDER_NOT_FOUND", "Order not found");
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/:id/aggregate", requireApiPermission("orders.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsed = orderId(request.params.id);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order ID");
  try {
    const context = orderContext(response);
    // The optional link never turns a working read into a failure: a rejected or thrown read is "unknown".
    const [result, url] = await Promise.all([orders.getAggregate(parsed.data as OrderId, context),
      Promise.resolve().then(() => orders.checkoutUrl(context.companyId, parsed.data as OrderId)).catch((error: unknown) => {
        log.warn({ event: "order_checkout_link_read_failed", errorCode: "CHECKOUT_LINK_READ_FAILED", err: error }, "order_checkout_link_read_failed");
        return null;
      })]);
    if (url && !url.success && url.error.code !== "SUBDOMAIN_REQUIRED") log.warn({ event: "order_checkout_link_read_failed", errorCode: url.error.code }, "order_checkout_link_read_failed");
    return result.success ? sendOrder(response, result.data, { checkoutLink: withSendUrl(checkoutLinkOf(result.data, url), result.data,
      { name: response.locals.auth.company.name, language: orders.buyerLanguageOf(response.locals.auth.company.country) }) }) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/:id/customer", requireApiPermission("orders.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsed = orderId(request.params.id);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order ID");
  try {
    const result = await orders.readCustomer(parsed.data as OrderId, orderContext(response));
    if (!result.success) return operationError(response, result.error);
    const { customer } = result.data;
    // The «Pago favorito» only on request (the web): installed mobile apps parse this answer strictly.
    const favorite = request.query.include === "favorite";
    return response.json(orderCustomerResponseSchema.parse({ customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone,
      document: customer.document ? { type: customer.document.type, number: customer.document.number } : null,
      ...(favorite ? { favoritePaymentMethodId: customer.favoritePaymentMethodId } : {}) } : null }));
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.get("/:id/payment-methods", requireApiPermission("orders.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsed = orderId(request.params.id);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order ID");
  try {
    const result = await orders.readPaymentMethods(parsed.data as OrderId, orderContext(response));
    return result.success ? response.json(toOrderPaymentMethodsJson(result.data)) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/pending", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = pendingOrderSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order input");
  try {
    const result = await orders.create(toCreateOrderInput(parsed.data), orderContext(response));
    return result.success ? sendOrder(response, result.data, { status: 201 }) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/immediate-sale", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = pendingOrderSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order input");
  try {
    const result = await orders.registerImmediateSale(toCreateOrderInput(parsed.data), orderContext(response));
    return result.success ? sendOrder(response, result.data, { status: 201 }) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/:id/payments", requireApiPermission("payments.record"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = orderId(request.params.id);
  const parsed = registerPaymentSchema.safeParse(request.body);
  if (!parsedId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment input");
  try {
    const input: RegisterPaymentInput = { orderId: parsedId.data as OrderId, paymentId: parsed.data.paymentId as PaymentId, source: parsed.data.source,
      amount: parsed.data.amount, choice: toPaymentChoice(parsed.data), deductStockIfPartial: parsed.data.deductStockIfPartial };
    const result = await orders.registerPayment(input, orderContext(response));
    return result.success ? response.json(registerPaymentResponseSchema.parse({ order: toOrderAggregateJson(result.data.order, result.data.stockDue) }))
      : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.put("/:id/delivery", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = orderId(request.params.id);
  const parsed = updateOrderDeliveryRequestSchema.safeParse(request.body);
  if (!parsedId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid delivery input");
  const context = orderContext(response);
  try {
    const selection = parseRatedDeliverySelection(parsed.data.delivery);
    if (!selection.success) return operationError(response, selection.error);
    const result = await orders.setDelivery({ orderId: parsedId.data as OrderId, delivery: selection.data, expectedPrice: parsed.data.expectedPrice }, context);
    return result.success ? response.json(toOrderAggregateJson(result.data.order, result.data.stockDue)) : operationError(response, result.error);
  } catch (cause) { return unexpected(response, cause, { operation: "set_order_delivery", orderId: parsedId.data, userId: context.userId }); }
});

orderRoutes.get("/:id/payments/:paymentId/wallet-candidates", requireApiPermission("payments.record"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsedId = orderId(request.params.id);
  const parsedPaymentId = z.uuid().safeParse(request.params.paymentId);
  if (!parsedId.success || !parsedPaymentId.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment ID");
  try {
    const result = await orders.listWalletCandidates({ orderId: parsedId.data as OrderId, paymentId: parsedPaymentId.data as PaymentId }, orderContext(response));
    return result.success ? response.json(walletCandidatesResponseSchema.parse({ candidates: result.data.map((candidate) => ({ ...candidate, occurredAt: candidate.occurredAt.toISOString() })) }))
      : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/:id/payments/:paymentId/wallet-match", requireApiPermission("payments.record"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = orderId(request.params.id);
  const parsedPaymentId = z.uuid().safeParse(request.params.paymentId);
  const parsed = confirmWithWalletPaymentSchema.safeParse(request.body);
  if (!parsedId.success || !parsedPaymentId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid read payment");
  try {
    const result = await orders.confirmWithWalletPayment({ orderId: parsedId.data as OrderId, paymentId: parsedPaymentId.data as PaymentId,
      walletPaymentId: parsed.data.walletPaymentId as WalletPaymentId }, orderContext(response));
    return result.success ? response.json(registerPaymentResponseSchema.parse({ order: toOrderAggregateJson(result.data.order, result.data.stockDue) }))
      : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/:id/payments/:paymentId/void", requireApiPermission("payments.void"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsedId = orderId(request.params.id);
  const parsedPaymentId = z.uuid().safeParse(request.params.paymentId);
  if (!parsedId.success || !parsedPaymentId.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment ID");
  try {
    const result = await orders.voidPayment({ orderId: parsedId.data as OrderId, paymentId: parsedPaymentId.data as PaymentId }, orderContext(response));
    return result.success ? sendOrder(response, result.data) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/:id/payments/:paymentId/reject", requireApiPermission("payments.record"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = orderId(request.params.id);
  const parsedPaymentId = z.uuid().safeParse(request.params.paymentId);
  const parsed = rejectPaymentSchema.safeParse(request.body);
  if (!parsedId.success || !parsedPaymentId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid rejection input");
  try {
    const result = await orders.rejectPayment({ orderId: parsedId.data as OrderId, paymentId: parsedPaymentId.data as PaymentId, reason: parsed.data.reason },
      orderContext(response));
    return result.success ? sendOrder(response, result.data.order) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

for (const [path, operation, permission] of [
  ["cancel", orders.cancel, "orders.cancel"], ["ship", orders.ship, "orders.dispatch"], ["deliver", orders.deliver, "orders.dispatch"],
] as const) {
  orderRoutes.post(`/:id/${path}`, requireApiPermission(permission), async (request, response: Response<unknown, PrivateLocals>) => {
    const parsed = orderId(request.params.id);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order ID");
    try {
      const result = await operation(parsed.data as OrderId, orderContext(response));
      return result.success ? sendOrder(response, result.data, path === "cancel" ? { parse: (json) => cancelOrderResponseSchema.parse(json) } : {}) : operationError(response, result.error);
    } catch (error) { return unexpected(response, error); }
  });
}

orderRoutes.patch("/:id/shipping", requireApiPermission("orders.dispatch"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = orderId(request.params.id);
  const parsed = updateOrderShippingSchema.safeParse(request.body);
  if (!parsedId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid shipping input");
  try {
    const result = await orders.updateShipping({ ...parsed.data, orderId: parsedId.data as OrderId, scheduledDispatchDate: parsed.data.scheduledDispatchDate as DispatchDate | null | undefined }, orderContext(response));
    return result.success ? sendOrder(response, result.data) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = createOrderSchema.safeParse(request.body);
  if (!parsed.success) {
    if (parsed.error.issues.some(issue => issue.path[0] === "customer"))
      return apiError(response, 422, "INVALID_ORDER", "Customer name and international phone (+51...) are required", [{ field: "customer", reason: "INVALID_CUSTOMER" }]);
    return apiError(response, 400, "INVALID_INPUT", "Invalid order input");
  }
  try {
    const input = toCreateOrderInput(parsed.data);
    const context = orderContext(response);
    if ("payment" in parsed.data) {
      const result = await orders.registerImmediateSale(input, context);
      return result.success ? sendOrder(response, result.data, { status: 201 }) : operationError(response, result.error);
    }
    let delivery: Omit<RatedSetDeliveryInput, "orderId"> | undefined;
    if (parsed.data.delivery) {
      const change = parsed.data.delivery;
      const selection = parseRatedDeliverySelection(change.delivery);
      if (!selection.success) return operationError(response, selection.error);
      delivery = { delivery: selection.data, expectedPrice: change.expectedPrice };
    }
    const result = await createConfiguredOrder({ ...input,
      payments: parsed.data.payments?.map(payment => ({ paymentId: payment.paymentId as PaymentId, amount: payment.amount, choice: toPaymentChoice(payment),
        deductStockIfPartial: payment.deductStockIfPartial })), delivery,
      deliverImmediately: parsed.data.deliverImmediately, shipImmediately: parsed.data.shipImmediately }, context);
    return result.success ? response.status(201).json(toOrderAggregateJson(result.data.order, result.data.stockDue)) : operationError(response, result.error);
  } catch (error) { return unexpected(response, error); }
});

orderRoutes.post("/:orderId/checkout-link", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  bindRequestOperation({ operation: "enable_checkout" });
  const id = orderId(request.params.orderId);
  if (!id.success || !z.strictObject({}).safeParse(request.body ?? {}).success) {
    bindRequestOperation({ outcome: "invalid_input" });
    return apiError(response, 422, "INVALID_INPUT", "Invalid checkout request");
  }
  try {
    const result = await orders.enableCheckout(id.data as OrderId, orderContext(response));
    if (!result.success) {
      if (result.error.code === "CHECKOUT_UNAVAILABLE") return apiError(response, 404, "ORDER_NOT_FOUND", "Order not found");
      if (result.error.code === "ORDER_CANCELLED") return apiError(response, 409, "ORDER_CANCELLED", "Order is cancelled");
      if (result.error.code === "SUBDOMAIN_REQUIRED") return apiError(response, 409, "SUBDOMAIN_REQUIRED", "Choose the catalog link to share this order");
      return apiError(response, 503, "SERVICE_UNAVAILABLE", "Checkout is unavailable");
    }
    return response.json(checkoutLinkSchema.parse(result.data));
  } catch (cause) {
    bindRequestOperation({ outcome: "technical_failure" });
    return unexpected(response, cause);
  }
});
