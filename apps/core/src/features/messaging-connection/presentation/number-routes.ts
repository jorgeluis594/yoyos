import express, { type Response } from "express";
import {
  messagingConnectionResponseSchema, reportLinkedNumberRequestSchema, reportLinkedNumberResponseSchema,
} from "@shared/contracts/messaging-connection";
import { messagingConnectionFeature } from "@core/src/features/business-features/composition";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { messagingNumber } from "@core/src/features/messaging-connection/composition";
import { parsePhoneNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { CompanyId } from "@shared/identity";

const accessOf = ({ auth }: PrivateLocals) => ({
  companyId: auth.company.id as CompanyId, userId: auth.user.id, featureOn: auth.features.includes(messagingConnectionFeature),
});
const unavailable = (response: Response) => apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");

/** The official connection as the app sees it: the connected number, and the report of the linked phone's number. */
export const messagingNumberRoutes = express.Router();

messagingNumberRoutes.get("/", requireApiPermission("chats.attend"), async (_request, response: Response<unknown, PrivateLocals>) => {
  const read = await messagingNumber.read(accessOf(response.locals));
  if (!read.success) return read.error.code === "PERSISTENCE_UNAVAILABLE" ? unavailable(response) : apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  return response.json(messagingConnectionResponseSchema.parse({ version: 1, connection: read.data }));
});

messagingNumberRoutes.put("/linked-number", requireApiPermission("chats.attend"), async (request, response: Response<unknown, PrivateLocals>) => {
  const parsed = reportLinkedNumberRequestSchema.safeParse(request.body);
  const phoneNumber = parsed.success ? parsePhoneNumber(parsed.data.phoneNumber) : null;
  if (!parsed.success || !phoneNumber?.success) return apiError(response, 400, "INVALID_INPUT", "Invalid input");
  const reported = await messagingNumber.report({ accountId: parsed.data.accountId, phoneNumber: phoneNumber.data }, accessOf(response.locals));
  if (!reported.success) return unavailable(response);
  return response.json(reportLinkedNumberResponseSchema.parse({ version: 1, result: reported.data }));
});
