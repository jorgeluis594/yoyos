import express, { type Response } from "express";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { inbox, type Inbox, type InboxAccess } from "@core/src/features/inbox/composition";
import {
  chatParamsSchema, conversationPageResponseSchema, conversationResponseSchema, listChatsRequestSchema, listChatsResponseSchema,
  markReadRequestSchema, readChatQuerySchema,
} from "@core/src/features/inbox/presentation/schemas";

/** A read that takes longer is reported. */
const slowReadMs = 500;

const accessOf = (response: Response<unknown, PrivateLocals>): InboxAccess => ({
  companyId: response.locals.auth.company.id as CompanyId,
  userId: response.locals.auth.user.id as UserId,
  canViewOrders: response.locals.auth.permissions.includes("orders.view"),
});

const invalidInput = (response: Response) => apiError(response, 400, "INVALID_INPUT", "Invalid inbox request");
/** A code of the inbox's own: only the web reads it, so the contracts shared with the app do not take it. */
const chatNotFound = (response: Response) => response.status(404).json({ code: "CHAT_NOT_FOUND", error: "Chat not found" });
const unavailable = (response: Response) => apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");

/** Dates become ISO strings, and what the schema does not name is left out. */
function send(response: Response, schema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } }, body: object) {
  const parsed = schema.safeParse(JSON.parse(JSON.stringify(body)));
  if (parsed.success) return response.json(parsed.data);
  log.error({ event: "inbox_response_invalid", errorCode: "INVALID_STORED_DATA" }, "inbox_response_invalid");
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}

async function timed<T>(companyId: string, read: "list" | "conversation", work: () => Promise<T>, rows: (result: T) => number): Promise<T> {
  const started = performance.now();
  const result = await work();
  const durationMs = Math.round(performance.now() - started);
  if (durationMs > slowReadMs) log.warn({ event: "inbox_read_slow", companyId, read, durationMs, rows: rows(result) }, "inbox_read_slow");
  return result;
}

/** Authenticated: mounted at `/api/inbox` after `requireApiCompany`. Never cached. */
export function createInboxRoutes(deps: Inbox) {
  const router = express.Router();
  router.use((_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });

  // A POST, so a name or a number searched never ends in access logs.
  router.post("/chats/list", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
    const input = listChatsRequestSchema.safeParse(request.body);
    if (!input.success) return invalidInput(response);
    const access = accessOf(response);
    const result = await timed(access.companyId, "list", () => deps.list(input.data, access), (listed) => listed.success ? listed.data.chats.length : 0);
    if (!result.success) return unavailable(response);
    return send(response, listChatsResponseSchema, { version: 1, serverNow: new Date(), ...result.data });
  });

  router.get("/chats/:chatId", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
    const params = chatParamsSchema.safeParse(request.params);
    if (!params.success) return chatNotFound(response);
    const query = readChatQuerySchema.safeParse(request.query);
    if (!query.success) return invalidInput(response);
    const access = accessOf(response);
    const before = query.data.before ?? null;
    const result = await timed(access.companyId, "conversation", () => deps.read({ chatId: params.data.chatId, before }, access),
      (read) => read.success ? read.data.items.length : 0);
    if (!result.success) return result.error.code === "CHAT_NOT_FOUND" ? chatNotFound(response) : unavailable(response);
    const { items, nextCursor, head } = result.data;
    const page = { version: 1, serverNow: new Date(), items, nextCursor: nextCursor && `${nextCursor.at.toISOString()}_${nextCursor.id}` };
    return head ? send(response, conversationResponseSchema, { ...page, ...head }) : send(response, conversationPageResponseSchema, page);
  });

  router.post("/chats/:chatId/read", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
    const params = chatParamsSchema.safeParse(request.params);
    if (!params.success) return chatNotFound(response);
    const input = markReadRequestSchema.safeParse(request.body);
    if (!input.success) return invalidInput(response);
    const result = await deps.markRead(params.data.chatId, new Date(input.data.upTo));
    if (!result.success) return result.error.code === "CHAT_NOT_FOUND" ? chatNotFound(response) : unavailable(response);
    return response.status(204).end();
  });

  return router;
}

export const inboxRoutes = createInboxRoutes(inbox);
