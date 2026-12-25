import express, { type Response } from "express";
import { saveDeliverySettingsSchema } from "@shared/contracts/delivery-settings";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { toDeliverySettingsResponse } from "@core/src/features/delivery-settings/presentation/settings-response";
import { deliverySettingsHttpError } from "@core/src/features/delivery-settings/presentation/settings-http-error";
import { installedAppRoutes } from "@core/src/features/delivery-settings/presentation/installed-app-routes";

export const deliverySettingsRoutes = express.Router();
deliverySettingsRoutes.use(installedAppRoutes);
deliverySettingsRoutes.get("/", requireApiPermission("orders.view"), async (_request, response: Response<unknown, PrivateLocals>) => {
  const context = { companyId: response.locals.auth.company.id, userId: response.locals.auth.user.id };
  try {
    const result = await deliverySettings.get(context);
    return result.success ? response.json(toDeliverySettingsResponse(result.data)) : deliverySettingsHttpError(response, result.error);
  } catch (cause) {
    log.error({ event: "delivery_settings_request_failed", operation: "get_delivery_settings", entryPoint: "api", userId: context.userId,
      errorCode: "INTERNAL_ERROR", err: cause }, "Unable to handle delivery settings request");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
});
deliverySettingsRoutes.put("/", requireApiPermission("settings.manage"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = saveDeliverySettingsSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid delivery settings input");
  const context = { companyId: response.locals.auth.company.id, userId: response.locals.auth.user.id };
  try {
    const result = await deliverySettings.save(parsed.data, context);
    return result.success ? response.json(toDeliverySettingsResponse(result.data)) : deliverySettingsHttpError(response, result.error);
  } catch (cause) {
    log.error({ event: "delivery_settings_request_failed", operation: "save_delivery_settings", entryPoint: "api", userId: context.userId,
      errorCode: "INTERNAL_ERROR", err: cause }, "Unable to handle delivery settings request");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
});
