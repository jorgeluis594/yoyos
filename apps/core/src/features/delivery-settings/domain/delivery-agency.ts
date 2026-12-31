import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { DistrictCode, Locations } from "@shared/locations";
import type { Result } from "@shared/result";
import type { CourierCatalogId, DeliverySettingsReadError } from "@core/src/features/delivery-settings/domain/delivery-settings";

export type DeliveryAgencyId = string & { readonly __brand: "DeliveryAgencyId" };
// System catalog row, loaded by hand from prisma/catalog/agencies.csv (D5): the app only reads it.
export type DeliveryAgency = Readonly<{
  id: DeliveryAgencyId; courierId: CourierCatalogId; name: string; address: string; districtCode: DistrictCode;
  enabled: boolean; courierEnabled: boolean;
}>;

const agencySchema = z.strictObject({
  id: z.uuid().transform(value => value as DeliveryAgencyId), courierId: z.uuid().transform(value => value as CourierCatalogId),
  name: z.string().trim().min(1).max(120), address: z.string().trim().min(1).max(500), districtCode: z.string(),
  enabled: z.boolean(), courierEnabled: z.boolean(),
});

/** An agency of a courier that works in the country of these places. */
export function parseDeliveryAgency(value: unknown, locations: Locations): Result<DeliveryAgency, DeliverySettingsReadError> {
  const parsed = agencySchema.safeParse(value);
  const district = parsed.success ? locations.parseDistrictCode(parsed.data.districtCode) : null;
  return parsed.success && district?.success ? ok({ ...parsed.data, districtCode: district.data })
    : err({ code: "INVALID_STORED_DATA", message: "Stored delivery agency is invalid" });
}
