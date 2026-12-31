import { chatRepliesRequestSchema, chatRepliesResponseSchema } from "@shared/contracts/automatic-replies";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const invalidResponse = { code: "INVALID_RESPONSE" as const, message: "Invalid chat replies response" };

export function createChatRepliesApi(request: Request) {
  return {
    /** Core accepts 1 to 100 ids per call. */
    async read(messageIds: readonly string[]): Promise<Result<readonly ChatReply[], TransportError>> {
      if (messageIds.length === 0) return ok([]);
      const body = chatRepliesRequestSchema.safeParse({ version: 1, messageIds: [...messageIds] });
      if (!body.success) return err(invalidResponse);
      const raw = await request("/api/messages/replies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body.data) });
      if (!raw.success) return raw;
      const parsed = chatRepliesResponseSchema.safeParse(raw.data);
      if (!parsed.success) return err(invalidResponse);
      return ok(parsed.data.replies.map((reply) => ({ ...reply, at: new Date(reply.at) })));
    },
  } as const;
}

export type ChatRepliesApi = ReturnType<typeof createChatRepliesApi>;
