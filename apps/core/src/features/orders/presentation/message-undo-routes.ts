import express, { type Response } from "express";
import { z } from "zod";
import { undoMessageErrorSchema, undoMessageResponseSchema } from "@shared/contracts/order-message-undo";
import type { Result } from "@shared/result";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { readsDispatch } from "@core/src/shared/presentation/reads-dispatch";
import { orders } from "@core/src/features/orders/composition";
import { requestOrderPlace } from "@core/src/features/orders/presentation/order-place-json";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { UndoMessageError, UndoMessageInput, UndoneMessage } from "@core/src/features/orders/application/undo-message-changes";
import type { LoadOrderReviewInput } from "@core/src/features/orders/application/load-order-review";
import type { OrderReviewProjection } from "@core/src/features/orders/domain/order-review";
import { toOrderReviewJson, undoRefusalJson } from "@core/src/features/orders/presentation/order-review-json";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";
import { readsChatPendings } from "@core/src/shared/presentation/reads-chat-pendings";
import { toOrderAggregateJson } from "@core/src/features/orders/presentation/order-json";
import { readsInStore } from "@core/src/shared/presentation/reads-in-store";
import { readsChatAdditions } from "@core/src/shared/presentation/reads-chat-additions";
import { readsFulfillmentAuthors } from "@core/src/shared/presentation/reads-fulfillment-authors";
import { readsAutomaticReplies } from "@core/src/shared/presentation/reads-automatic-replies";
import { findAskedByYoyos } from "@core/src/composition/asked-by-yoyos";
import type { FindAskedByYoyos } from "@core/src/features/orders/application/asked-by-yoyos";

export type MessageUndoRoutesDependencies = Readonly<{
  undo: (input: UndoMessageInput, access: OrderAccess) => Promise<Result<UndoneMessage, UndoMessageError>>;
  /** Passed on only for a client that sends `x-automatic-replies: 1`. */
  findAskedByYoyos?: FindAskedByYoyos;
  /** The review of the order after the undo, read once the undo is committed. */
  loadReview: (input: LoadOrderReviewInput, access: OrderAccess, findAskedByYoyos?: FindAskedByYoyos) => Promise<Result<OrderReviewProjection, Readonly<{ code: string; message: string }>>>;
}>;

const paramsSchema = z.strictObject({ orderId: z.uuid(), messageId: z.uuid() });

/** Authenticated: mounted after `requireApiCompany`. `POST /api/orders/:orderId/messages/:messageId/undo`: 200, 409 refused, 404, 503. */
export function createMessageUndoRoutes(deps: MessageUndoRoutesDependencies) {
  const router = express.Router();
  router.post("/:orderId/messages/:messageId/undo", requireApiPermission("orders.sell"), async (request, response: Response<unknown, PrivateLocals>) => {
    const params = paramsSchema.safeParse(request.params);
    if (!params.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order or message id");
    const access = { companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId };
    // The row of a seller's choice carries the id of the choice where a message row carries the message id.
    const input = { orderId: params.data.orderId as OrderId, sourceId: params.data.messageId as ChatMessageId };
    const undone = await deps.undo(input, access);
    if (!undone.success) return undoFailure(response, input, undone.error, readsDiscounts(request));
    const review = await deps.loadReview({ orderId: input.orderId }, access, readsAutomaticReplies(request) ? deps.findAskedByYoyos : undefined);
    if (!review.success) return apiError(response, 503, "SERVICE_UNAVAILABLE", "Order review unavailable");
    const body = undoMessageResponseSchema.safeParse({ order: toOrderAggregateJson(undone.data.order, undone.data.stockDue, { discounts: readsDiscounts(request), dispatch: readsDispatch(request), inStore: readsInStore(request), additions: readsChatAdditions(request), authors: readsFulfillmentAuthors(request), place: await requestOrderPlace(undone.data.order.id, response) }), review: toOrderReviewJson(review.data, { discounts: readsDiscounts(request), chatPendings: readsChatPendings(request) }) });
    if (!body.success) {
      log.error({ event: "order_message_undo_response_invalid", errorCode: "INVALID_STORED_DATA" }, "order_message_undo_response_invalid");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
    return response.set("Cache-Control", "no-store").json(body.data);
  });
  return router;
}

function undoFailure(response: Response<unknown, PrivateLocals>, input: UndoMessageInput, error: UndoMessageError, discounts: boolean) {
  switch (error.code) {
    case "ORDER_NOT_FOUND":
    case "MESSAGE_CHANGES_NOT_FOUND":
      return apiError(response, 404, "NOT_FOUND", "Order or message not found");
    case "UNDO_REFUSED":
      log.info({ event: "order_message_undo_refused", companyId: response.locals.auth.company.id, orderId: input.orderId, messageId: input.sourceId, reason: error.reason }, "order_message_undo_refused");
      return response.status(409).json(undoMessageErrorSchema.parse({ code: "UNDO_REFUSED", error: error.message, reason: undoRefusalJson(error.reason, { discounts }), ...(error.variantId ? { variantId: error.variantId } : {}) }));
    default:
      return apiError(response, 503, "SERVICE_UNAVAILABLE", "Undo unavailable");
  }
}

export const messageUndoRoutes = createMessageUndoRoutes({ undo: orders.undoMessage, loadReview: orders.loadOrderReview, findAskedByYoyos });
