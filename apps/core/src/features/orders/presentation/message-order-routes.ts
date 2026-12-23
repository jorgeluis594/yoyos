import express, { type Response } from "express";
import { chatOrdersRequestSchema, chatOrdersResponseSchema } from "@shared/contracts/message-orders";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import type { Result } from "@shared/result";
import { orders } from "@core/src/features/orders/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatOrders, FindChatOrdersError } from "@core/src/features/orders/application/find-chat-orders";

export type MessageOrderRoutesDependencies = Readonly<{
  findChatOrders: (messageIds: readonly ChatMessageId[]) => Promise<Result<ChatOrders, FindChatOrdersError>>;
}>;

/** Authenticated: mounted after `requireApiCompany`. `POST /api/messages/orders`: 200, 400, 503. Never cached: marks and the order in progress change with the chat. */
export function createMessageOrderRoutes(deps: MessageOrderRoutesDependencies) {
  const router = express.Router();
  router.post("/orders", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
    const started = performance.now();
    const input = chatOrdersRequestSchema.safeParse(request.body);
    if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid message ids");
    const messageIds = [...new Set(input.data.messageIds)] as ChatMessageId[];
    const found = await deps.findChatOrders(messageIds);
    if (!found.success) {
      if (found.error.code === "INVALID_INPUT") return apiError(response, 400, "INVALID_INPUT", "Invalid message ids");
      return apiError(response, 503, "SERVICE_UNAVAILABLE", "Chat orders unavailable");
    }
    const { marks, orderInProgress } = found.data;
    const body = chatOrdersResponseSchema.safeParse({
      version: 1,
      marks: marks.map((mark) => ({ messageId: mark.messageId, kind: mark.kind, order: { id: mark.orderId, number: mark.number } })),
      orderInProgress: orderInProgress && { id: orderInProgress.order.id, number: orderInProgress.order.number, total: orderInProgress.order.total,
        paymentStatus: orderInProgress.payment.status, balanceDue: orderInProgress.payment.balanceDue },
    });
    if (!body.success) {
      log.error({ event: "chat_orders_response_invalid", errorCode: "INVALID_STORED_DATA" }, "chat_orders_response_invalid");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
    log.debug({ event: "chat_orders_read", messageCount: messageIds.length, markCount: marks.length, hasOrderInProgress: orderInProgress !== null, durationMs: Math.round(performance.now() - started) }, "chat_orders_read");
    return response.set("Cache-Control", "no-store").json(body.data);
  });
  return router;
}

export const messageOrderRoutes = createMessageOrderRoutes({ findChatOrders: orders.findChatOrders });
