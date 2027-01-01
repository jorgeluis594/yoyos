import express, { type Response } from "express";
import { changeReplySettingsRequestSchema, replyMessageCountResponseSchema, replySettingsResponseSchema } from "@shared/contracts/automatic-replies";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { requireApiFeature } from "@core/src/features/business-features/http-composition";
import { automaticRepliesFeature } from "@core/src/features/business-features/composition";
import { replySettings, type ReplySettingsOperations } from "@core/src/features/automatic-replies/composition";
import type { ChangeReplySettingsError, ReplySettingsView } from "@core/src/features/automatic-replies/application/reply-settings";
import { messagingConnection } from "@core/src/features/messaging-connection/composition";
import { freeMessagesPerMonth } from "@core/src/features/messaging-connection/domain/message-count";
import { toReplySettingsResponse } from "@core/src/features/automatic-replies/presentation/settings-response";

const accessOf = (response: Response<unknown, PrivateLocals>) =>
  ({ companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId });

function send(response: Response, view: ReplySettingsView) {
  const body = replySettingsResponseSchema.safeParse(toReplySettingsResponse(view));
  return body.success ? response.json(body.data) : apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}

function refuse(response: Response, error: ChangeReplySettingsError) {
  switch (error.code) {
    case "INVALID_PAUSE": return apiError(response, 400, "INVALID_INPUT", "Invalid pause");
    case "INVALID_KEYWORD": return apiError(response, 400, "INVALID_KEYWORD", "Invalid keyword");
    case "REPLY_CONNECTION_REQUIRED": return apiError(response, 409, "REPLY_CONNECTION_REQUIRED", "No connection to send replies");
    case "SUBDOMAIN_REQUIRED": return apiError(response, 409, "SUBDOMAIN_REQUIRED", "Choose the store link first");
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    default: return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

export function createReplySettingsRoutes(settings: ReplySettingsOperations) {
  const routes = express.Router();
  routes.use((_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
  routes.use(requireApiFeature(automaticRepliesFeature));

  routes.get("/", requireApiPermission("settings.manage"), async (_request, response: Response<unknown, PrivateLocals>) => {
    const result = await settings.get(accessOf(response));
    return result.success ? send(response, result.data) : refuse(response, result.error);
  });

  routes.put("/", requireApiPermission("settings.manage"), async (request, response: Response<unknown, PrivateLocals>) => {
    if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
    const input = changeReplySettingsRequestSchema.safeParse(request.body);
    if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid reply settings");
    const result = await settings.change(input.data.change, accessOf(response));
    return result.success ? send(response, result.data) : refuse(response, result.error);
  });

  return routes;
}

export const replySettingsRoutes = createReplySettingsRoutes(replySettings);

export function createMessageCountRoutes(read: typeof messagingConnection.messageCount) {
  const routes = express.Router();
  routes.use((_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
  routes.use(requireApiFeature(automaticRepliesFeature));

  routes.get("/", requireApiPermission("settings.manage"), async (_request, response: Response<unknown, PrivateLocals>) => {
    const result = await read(accessOf(response).companyId);
    if (!result.success) return result.error.code === "PERSISTENCE_UNAVAILABLE"
      ? apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable") : apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    const body = replyMessageCountResponseSchema.safeParse({ version: 1, count: result.data && { ...result.data, free: freeMessagesPerMonth } });
    return body.success ? response.json(body.data) : apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  });

  return routes;
}

export const messageCountRoutes = createMessageCountRoutes(messagingConnection.messageCount);
