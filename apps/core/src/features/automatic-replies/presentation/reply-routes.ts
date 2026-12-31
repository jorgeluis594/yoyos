import express, { type Response } from "express";
import { chatRepliesRequestSchema, chatRepliesResponseSchema } from "@shared/contracts/automatic-replies";
import type { Result } from "@shared/result";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { requireApiFeature } from "@core/src/features/business-features/http-composition";
import { automaticRepliesFeature } from "@core/src/features/business-features/composition";
import type { ChatReply, FindChatRepliesError } from "@core/src/features/automatic-replies/application/find-chat-replies";
import { automaticReplies } from "@core/src/features/automatic-replies/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

export type ReplyRoutesDependencies = Readonly<{
  findChatReplies: (messageIds: readonly ChatMessageId[]) => Promise<Result<readonly ChatReply[], FindChatRepliesError>>;
}>;

/** Authenticated: mounted after `requireApiCompany`. `POST /api/messages/replies`: 200, 400, 403, 503. Never cached: a reply changes state. */
export function createReplyRoutes(deps: ReplyRoutesDependencies) {
  const router = express.Router();
  // Guards only its own route: the router shares `/api/messages` with others.
  router.post("/replies", requireApiPermission("chats.attend"), requireApiFeature(automaticRepliesFeature), async (request, response: Response<unknown, PrivateLocals>) => {
    const input = chatRepliesRequestSchema.safeParse(request.body);
    if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid message ids");
    const found = await deps.findChatReplies([...new Set(input.data.messageIds)] as ChatMessageId[]);
    if (!found.success) {
      if (found.error.code === "INVALID_INPUT") return apiError(response, 400, "INVALID_INPUT", "Invalid message ids");
      return apiError(response, 503, "SERVICE_UNAVAILABLE", "Replies unavailable");
    }
    const body = chatRepliesResponseSchema.safeParse({ version: 1, replies: found.data.map((reply) => ({ ...reply, at: reply.at.toISOString() })) });
    if (!body.success) {
      log.error({ event: "chat_replies_response_invalid", errorCode: "INVALID_STORED_DATA" }, "chat_replies_response_invalid");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
    return response.set("Cache-Control", "no-store").json(body.data);
  });
  return router;
}

export const replyRoutes = createReplyRoutes({ findChatReplies: automaticReplies.findChatReplies });
