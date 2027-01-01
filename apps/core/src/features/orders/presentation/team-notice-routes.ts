import express, { type Response } from "express";
import { z } from "zod";
import { teamNoticeTargetResponseSchema } from "@shared/contracts/seller-notices";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { teamNotices } from "@core/src/features/notifications/composition";

/** Authenticated: mounted after `requireApiCompany`, so the lookup already runs in the session's company. */
export const teamNoticeRoutes = express.Router();

const noticeIdSchema = z.uuid();

teamNoticeRoutes.get("/:noticeId/target", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
  const noticeId = noticeIdSchema.safeParse(request.params.noticeId);
  if (!noticeId.success) return apiError(response, 400, "INVALID_INPUT", "Invalid notice id");
  const found = await teamNotices.open(noticeId.data);
  if (!found.success) {
    if (found.error.code === "NOTICE_NOT_FOUND") return apiError(response, 404, "NOTICE_NOT_FOUND", "Notice not found");
    if (found.error.code === "NOTICE_NOT_SUPPORTED") return apiError(response, 404, "NOTICE_NOT_SUPPORTED", "Notice not supported");
    return apiError(response, 503, "SERVICE_UNAVAILABLE", "Team notices unavailable");
  }
  const body = teamNoticeTargetResponseSchema.safeParse({ version: 1, target: found.data });
  if (!body.success) {
    log.error({ event: "team_notice_target_invalid", errorCode: "INVALID_STORED_DATA" }, "team_notice_target_invalid");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
  return response.set("Cache-Control", "no-store").json(body.data);
});
