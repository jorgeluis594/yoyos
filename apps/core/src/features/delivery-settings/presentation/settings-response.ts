import { deliverySettingsSchema, type DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import type { DeliverySettings } from "@core/src/features/delivery-settings/domain/delivery-settings";

export function toDeliverySettingsResponse(settings: DeliverySettings): DeliverySettingsResponse {
  return deliverySettingsSchema.parse({ ...settings, // Installed apps and the web still read `enabled`; core no longer does, so every company courier answers as on.
    couriers: settings.couriers.map(({ id, catalogId, name }) => ({ id, courierId: catalogId, name, enabled: true })) });
}
