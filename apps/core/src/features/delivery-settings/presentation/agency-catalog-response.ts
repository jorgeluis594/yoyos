import { agencyCatalogSchema } from "@shared/contracts/delivery-settings";
import type { Locations } from "@shared/locations";
import type { DeliveryAgency } from "@core/src/features/delivery-settings/domain/delivery-agency";

export function parseAgencyCatalogResponse({ agencies, locations }: Readonly<{ agencies: readonly DeliveryAgency[]; locations: Locations | null }>) {
  return agencyCatalogSchema.safeParse({ agencies: agencies.map(agency => ({ id: agency.id, courierId: agency.courierId, name: agency.name,
    address: agency.address, location: locations?.deliveryDistrict(agency.districtCode), enabled: agency.enabled })) });
}
