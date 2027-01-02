import express, { type Response } from "express";
import { z } from "zod";
import { ok } from "@shared/functional";
import type { DispatchDate } from "@shared/dispatch-date";
import { changeOrderDeliveryRequestSchema } from "@shared/contracts/orders";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";
import { readsDispatch } from "@core/src/shared/presentation/reads-dispatch";
import type { DeliveryRouteChange } from "@core/src/features/orders/application/set-delivery";
import { dispatchRequestOf } from "@core/src/features/orders/domain/delivery-dispatch";
import { orders } from "@core/src/features/orders/composition";
import { requestOrderPlace } from "@core/src/features/orders/presentation/order-place-json";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import { operationError, unexpected } from "@core/src/features/orders/presentation/order-api-errors";
import { sendOrderDiscountError } from "@core/src/features/orders/presentation/order-discount-errors";
import { toOrderAggregateJson } from "@core/src/features/orders/presentation/order-json";
import { readsInStore } from "@core/src/shared/presentation/reads-in-store";
import { readsChatAdditions } from "@core/src/shared/presentation/reads-chat-additions";
import { readsFulfillmentAuthors } from "@core/src/shared/presentation/reads-fulfillment-authors";

/** Authenticated: mounted after `requireApiCompany`, so every read and write runs in the session's company. */
export const orderDeliveryRoutes = express.Router();

orderDeliveryRoutes.put("/:id/delivery", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsedId = z.uuid().safeParse(request.params.id);
  const parsed = changeOrderDeliveryRequestSchema.safeParse(request.body);
  if (!parsedId.success || !parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid delivery input");
  const context = { companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId };
  const client = { discounts: readsDiscounts(request), dispatch: readsDispatch(request), inStore: readsInStore(request), additions: readsChatAdditions(request), authors: readsFulfillmentAuthors(request) };
  try {
    const change = routeChangeOf(parsed.data);
    if (!change.success) return operationError(response, change.error);
    const result = await orders.setDelivery({ orderId: parsedId.data as OrderId, change: change.data,
      dispatch: dispatchRequestOf(parsed.data.scheduledDispatchDate as DispatchDate | null | undefined),
      ...("freeDeliveryLoss" in parsed.data && parsed.data.freeDeliveryLoss ? { freeDeliveryLoss: parsed.data.freeDeliveryLoss } : {}) }, context);
    return result.success ? response.json(toOrderAggregateJson(result.data.order, result.data.stockDue, { ...client, place: await requestOrderPlace(result.data.order.id, response) }))
      : result.error.code === "FREE_DELIVERY_LOST" ? sendOrderDiscountError(response, result.error, client.discounts)
      : operationError(response, result.error);
  } catch (cause) { return unexpected(response, cause, { operation: "set_order_delivery", orderId: parsedId.data, userId: context.userId }); }
});

/** Which of the three bodies arrived: a new delivery, a correction of it, or only the day. */
function routeChangeOf(body: z.output<typeof changeOrderDeliveryRequestSchema>) {
  if ("amendment" in body) return ok<DeliveryRouteChange>({ kind: "amend", amendment: body.amendment });
  if (!("delivery" in body)) return ok<DeliveryRouteChange>({ kind: "day" });
  const selection = parseRatedDeliverySelection(body.delivery);
  return selection.success ? ok<DeliveryRouteChange>({ kind: "replace", selection: selection.data, expectedPrice: body.expectedPrice }) : selection;
}
