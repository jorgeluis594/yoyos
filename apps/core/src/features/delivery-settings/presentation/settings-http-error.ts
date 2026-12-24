import type { Response } from "express";
import { apiError } from "@core/src/shared/infrastructure/api-auth-middleware";
import type { DeliverySettingsError } from "@core/src/features/delivery-settings/domain/delivery-settings";

export function deliverySettingsHttpError(response: Response, error: DeliverySettingsError) {
  switch (error.code) {
    case "INVALID_DELIVERY_SETTINGS": return apiError(response, 422, error.code, "Invalid delivery settings");
    case "DELIVERY_SETTINGS_CONFLICT": return apiError(response, 409, error.code, "Delivery settings changed; reload before saving again");
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    case "INVALID_STORED_DATA": return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}
