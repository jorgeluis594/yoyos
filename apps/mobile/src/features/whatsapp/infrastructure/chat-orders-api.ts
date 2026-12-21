import { chatOrdersResponseSchema, type ChatOrdersRequest } from "@shared/contracts/message-orders";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { ChatOrders } from "@mobile/features/whatsapp/domain/chat-orders";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

export function createChatOrdersApi(request: Request) {
  return {
    /** Core accepts 1 to 100 ids of one chat per call. */
    async findChatOrders(messageIds: readonly string[]): Promise<Result<ChatOrders, TransportError>> {
      if (messageIds.length === 0) return ok({ marks: new Map(), orderInProgress: null });
      const body: ChatOrdersRequest = { version: 1, messageIds: [...messageIds] };
      const raw = await request("/api/messages/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!raw.success) return raw;
      const parsed = chatOrdersResponseSchema.safeParse(raw.data);
      if (!parsed.success) return err({ code: "INVALID_RESPONSE", message: "Invalid chat orders response" });
      return ok({
        marks: new Map(parsed.data.marks.map((mark) => [mark.messageId, { kind: mark.kind, orderId: mark.order.id, number: mark.order.number }])),
        orderInProgress: parsed.data.orderInProgress,
      });
    },
  } as const;
}

export type ChatOrdersApi = ReturnType<typeof createChatOrdersApi>;
