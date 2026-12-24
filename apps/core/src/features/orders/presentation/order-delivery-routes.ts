import express, { type Response } from "express";
import { z } from "zod";
import { updateOrderDeliveryRequestSchema } from "@shared/contracts/orders";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";
import { orders } from "@core/src/features/orders/composition";
import { requestOrderPlace } from "@core/src/features/orders/presentation/order-place-json";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import { operationError, unexpected } from "@core/src/features/orders/presentation/order-api-errors";
import { sendOrderDiscountError } from "@core/src/features/orders/presentation/order-discount-errors";
import { toOrderAggregateJson } from "@core/src/features/orders/presentation/order-json";

/** Authenticated: mounted after `requireApiCompany`, so every read and write runs in the session's company. */
export const orderDeliveryRoutes = express.Router();

orderDeliveryRoutes.put("/:id/delivery", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = z.uuid().safeParse(request.params.id);
  const parsed = updateOrderDeliveryRequestSchema.safeParse(request.body);
  if (!parsedId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid delivery input");
  const context = { companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId };
  try {
    const selection = parseRatedDeliverySelection(parsed.data.delivery);
    if (!selection.success) return operationError(response, selection.error);
    const result = await orders.setDelivery({ orderId: parsedId.data as OrderId, delivery: selection.data, expectedPrice: parsed.data.expectedPrice,
      ...parsed.data.freeDeliveryLoss ? { freeDeliveryLoss: parsed.data.freeDeliveryLoss } : {} }, context);
    return result.success ? response.json(toOrderAggregateJson(result.data.order, result.data.stockDue, { discounts: readsDiscounts(request), place: await requestOrderPlace(result.data.order.id, response) }))
      : result.error.code === "FREE_DELIVERY_LOST" ? sendOrderDiscountError(response, result.error, readsDiscounts(request))
      : operationError(response, result.error);
  } catch (cause) { return unexpected(response, cause, { operation: "set_order_delivery", orderId: parsedId.data, userId: context.userId }); }
});
