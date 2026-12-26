import { z } from "zod";
import {
  addPendingRequestSchema, askPendingRequestSchema, askPendingResponseSchema, chatPendingsErrorSchema, chatPendingsRequestSchema, chatPendingsResponseSchema,
  declinePendingRequestSchema, resolutionResponseSchema, undoResolutionRequestSchema,
} from "@shared/contracts/chat-pendings";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { ChatPendingsApi, PendingsApiError } from "@mobile/features/whatsapp/application/ports";
import type { CoreMessageId } from "@mobile/features/whatsapp/domain/ids";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const invalidResponse = { code: "INVALID_RESPONSE" as const, message: "Invalid chat pendings response" };

function apiError(error: TransportError): PendingsApiError {
  const known = error.http ? chatPendingsErrorSchema.safeParse(error.http.body) : null;
  if (!known?.success) return { code: error.code, message: error.message };
  const { code, error: message, orderNumber, reason, variantId } = known.data;
  return { code, message, ...(orderNumber === undefined ? {} : { orderNumber }), ...(reason ? { reason } : {}), ...(variantId ? { variantId } : {}) };
}

export function createChatPendingsApi(request: Request): ChatPendingsApi {
  const post = (path: string, body: unknown) => request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const segment = (id: string) => encodeURIComponent(id);

  /** Validates the body, sends it and validates the answer of one write. */
  async function write<Body, Answer>(path: string, bodySchema: z.ZodType<Body>, body: unknown, answerSchema: z.ZodType<Answer>): Promise<Result<Answer, PendingsApiError>> {
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) return err({ code: "INVALID_INPUT", message: "Invalid pending write" });
    const raw = await post(path, parsed.data);
    if (!raw.success) return err(apiError(raw.error));
    const answer = answerSchema.safeParse(raw.data);
    return answer.success ? ok(answer.data) : err(invalidResponse);
  }
  const pendingPath = (messageId: string, pendingId: string, action: string) => `/api/messages/${segment(messageId)}/pendings/${segment(pendingId)}/${action}`;
  const done = (result: Result<unknown, PendingsApiError>): Result<void, PendingsApiError> => result.success ? ok(undefined) : err(result.error);

  return {
    async read(messageIds) {
      if (messageIds.length === 0) return ok({ pendings: [], current: null, resolutions: [] });
      const body = chatPendingsRequestSchema.safeParse({ version: 1, messageIds: [...messageIds] });
      if (!body.success) return err(invalidResponse);
      const raw = await post("/api/messages/pendings", body.data);
      if (!raw.success) return raw;
      const parsed = chatPendingsResponseSchema.safeParse(raw.data);
      if (!parsed.success) return err(invalidResponse);
      const { pendings, current, resolutions } = parsed.data;
      const branded = <T extends { messageId: string }>(value: T) => ({ ...value, messageId: value.messageId as CoreMessageId });
      return ok({ pendings: pendings.map(branded), current: current && branded(current), resolutions: resolutions.map(branded) });
    },
    add: async ({ messageId, pendingId, resolutionId, revision, variantId, quantity, seen }) =>
      done(await write(pendingPath(messageId, pendingId, "add"), addPendingRequestSchema, { version: 1, resolutionId, revision, variantId, quantity, seen }, resolutionResponseSchema)),
    decline: async ({ messageId, pendingId, resolutionId, revision }) =>
      done(await write(pendingPath(messageId, pendingId, "decline"), declinePendingRequestSchema, { version: 1, resolutionId, revision }, resolutionResponseSchema)),
    async ask({ messageId, pendingId, askId, revision, productId }) {
      const answer = await write(pendingPath(messageId, pendingId, "ask"), askPendingRequestSchema, { version: 1, askId, revision, productId }, askPendingResponseSchema);
      return answer.success ? ok({ question: answer.data.question }) : answer;
    },
    undo: async (resolutionId) =>
      done(await write(`/api/messages/resolutions/${segment(resolutionId)}/undo`, undoResolutionRequestSchema, { version: 1 }, resolutionResponseSchema)),
  };
}
