import express, { type Request, type Response } from "express";
import { z } from "zod";
import { addOrderItemRequestSchema, editOrderItemsErrorSchema, editOrderItemsRequestSchema, editOrderItemsResponseSchema, orderItemPhotosResponseSchema } from "@shared/contracts/order-items-edit";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { readsDispatch } from "@core/src/shared/presentation/reads-dispatch";
import { orders } from "@core/src/features/orders/composition";
import { requestOrderPlace } from "@core/src/features/orders/presentation/order-place-json";
import type { AdditionId, EditOrderInput } from "@core/src/features/orders/application/edit-order";
import { parseOrderLineQuantity, type OrderLineRequest } from "@core/src/features/orders/domain/order-edit";
import { parseOrderRevision } from "@core/src/features/orders/domain/order-revisions";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";
import { sendOrderDiscountError } from "@core/src/features/orders/presentation/order-discount-errors";
import { toOrderAggregateJson } from "@core/src/features/orders/presentation/order-json";
import { sellingAccessOf } from "@core/src/features/orders/application/selling-access";
import { readsInStore } from "@core/src/shared/presentation/reads-in-store";
import { readsChatAdditions } from "@core/src/shared/presentation/reads-chat-additions";
import { readsFulfillmentAuthors } from "@core/src/shared/presentation/reads-fulfillment-authors";

/** Authenticated: mounted after `requireApiCompany`, so every read and write runs in the session's company. */
export const orderItemsRoutes = express.Router();

const refusal = (response: Response, status: 400 | 409 | 422, error: z.input<typeof editOrderItemsErrorSchema>) =>
  response.status(status).json(editOrderItemsErrorSchema.parse(error));

/** The request's brands: the revision and the quantities. A malformed value is an invalid request. */
function itemsInputOf(orderId: OrderId, body: z.infer<typeof editOrderItemsRequestSchema>): EditOrderInput | null {
  const base = parseOrderRevision(body.base);
  const lines: OrderLineRequest[] = [];
  for (const line of body.lines) {
    const quantity = parseOrderLineQuantity(line.quantity);
    if (!quantity.success) return null;
    lines.push({ variantId: line.variantId as VariantId, quantity: quantity.data, ...line.discount !== undefined ? { discount: line.discount } : {} });
  }
  const [first, ...rest] = lines;
  return base.success && first ? { orderId, items: { base: base.data, lines: [first, ...rest], ...body.orderDiscount !== undefined ? { orderDiscount: body.orderDiscount } : {} },
    ...body.freeDeliveryLoss ? { freeDeliveryLoss: body.freeDeliveryLoss } : {} } : null;
}

/** Both ways of saving items answer the same order and the same errors; an addition never answers `ORDER_CHANGED`, as it carries no revision. */
async function saveItems(request: Request, response: Response<unknown, PrivateLocals>, orderId: OrderId, input: EditOrderInput) {
  const { auth } = response.locals;
  try {
    const result = await orders.edit(input, sellingAccessOf(auth));
    if (!result.success) {
      const error = result.error;
      switch (error.code) {
        case "ORDER_CHANGED": return refusal(response, 409, { code: "ORDER_CHANGED", error: "The order changed since it was loaded" });
        case "DELIVERY_LOCKED": return refusal(response, 409, { code: "DELIVERY_LOCKED", error: "The order can no longer be edited" });
        case "ORDER_CANCELLED": return refusal(response, 409, { code: "ORDER_CANCELLED", error: "Order is cancelled" });
        case "VARIANT_NOT_FOUND": return refusal(response, 422, { code: "VARIANT_NOT_FOUND", error: "Variant not found", variantId: error.variantId });
        case "INVALID_DISCOUNT":
        case "DISCOUNTS_COVER_PRODUCTS":
        case "SELLER_DISCOUNT_LIMIT":
        case "FREE_DELIVERY_LOST": return sendOrderDiscountError(response, error, readsDiscounts(request));
        case "INVALID_ORDER":
        case "INVALID_INPUT": return refusal(response, 400, { code: "INVALID_INPUT", error: "Invalid items edit" });
        case "ORDER_NOT_FOUND": return apiError(response, 404, "ORDER_NOT_FOUND", "Order not found");
        case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
        default:
          log.error({ event: "order_items_edit_failed", operation: "edit_order_items", entryPoint: "mobile_api", orderId: orderId, userId: auth.user.id, errorCode: error.code }, "Unable to edit the order items");
          return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
      }
    }
    const { order, stockDue } = result.data;
    const json = toOrderAggregateJson(order, stockDue, { discounts: readsDiscounts(request), dispatch: readsDispatch(request), inStore: readsInStore(request), additions: readsChatAdditions(request), authors: readsFulfillmentAuthors(request), place: await requestOrderPlace(order.id, response) });
    return response.json(editOrderItemsResponseSchema.parse({ order: json, revisions: orders.revisions(order), applied: result.data.applied.filter((part) => part === "items"), stockDue: json.stockDue }));
  } catch (cause) {
    log.error({ event: "order_items_edit_failed", operation: "edit_order_items", entryPoint: "mobile_api", orderId: orderId, userId: auth.user.id, errorCode: "INTERNAL_ERROR", err: cause }, "Unable to edit the order items");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

/** Mobile item editing: the final lines of the order, applied by the same `editOrder` the web edit uses, so revisions and locks are the web's. */
orderItemsRoutes.patch("/:orderId/items", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  const id = z.uuid().safeParse(request.params.orderId);
  const body = editOrderItemsRequestSchema.safeParse(request.body);
  if (!id.success || !body.success) return refusal(response, 400, { code: "INVALID_INPUT", error: "Invalid items edit" });
  const input = itemsInputOf(id.data as OrderId, body.data);
  if (!input) return refusal(response, 400, { code: "INVALID_INPUT", error: "Invalid items edit" });
  return saveItems(request, response, id.data as OrderId, input);
});

/** Adds one product from the order detail; repeating its `additionId` answers the order without writing. */
orderItemsRoutes.post("/:orderId/items", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  const id = z.uuid().safeParse(request.params.orderId);
  const body = addOrderItemRequestSchema.safeParse(request.body);
  if (!id.success || !body.success) return refusal(response, 400, { code: "INVALID_INPUT", error: "Invalid addition" });
  const quantity = parseOrderLineQuantity(body.data.quantity);
  if (!quantity.success) return refusal(response, 400, { code: "INVALID_INPUT", error: "Invalid addition" });
  const orderId = id.data as OrderId;
  return saveItems(request, response, orderId, { orderId, items: { add: { additionId: body.data.additionId as AdditionId, variantId: body.data.variantId as VariantId, quantity: quantity.data } } });
});

orderItemsRoutes.get("/:orderId/item-photos", requireApiPermission("orders.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const id = z.uuid().safeParse(request.params.orderId);
  if (!id.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order id");
  const { auth } = response.locals;
  try {
    const result = await orders.readItemPhotos({ orderId: id.data as OrderId }, sellingAccessOf(auth));
    if (result.success) return response.json(orderItemPhotosResponseSchema.parse({ version: 1, photos: [...result.data].map(([variantId, url]) => ({ variantId, url })) }));
    if (result.error.code === "ORDER_NOT_FOUND") return apiError(response, 404, "ORDER_NOT_FOUND", "Order not found");
    if (result.error.code === "PERSISTENCE_UNAVAILABLE") return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  } catch (cause) {
    log.error({ event: "order_item_photos_failed", orderId: id.data, userId: auth.user.id, errorCode: "INTERNAL_ERROR", err: cause }, "order_item_photos_failed");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
});
