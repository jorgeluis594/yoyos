import { deliveryZonesSchema, type DeliveryOptionContract } from "@shared/contracts/delivery-settings";
import type { DeliveryZonesState } from "@core/src/features/delivery-settings/application/delivery-zones";
import { peruDeliveryDistrict } from "@shared/peru-geography";
import type { DeliveryOption } from "@core/src/features/delivery-settings/domain/delivery-zone";

// Installed apps still read the chosen agencies of an option: it answers every active agency of its courier, as if all were chosen.
function toOptionContract(option: DeliveryOption, agencies: DeliveryZonesState["agencies"]): DeliveryOptionContract {
  const common = { id: option.id, name: option.name, enabled: option.enabled, price: option.price, deliveryPayment: option.deliveryPayment, extraFee: option.extraFee };
  return option.method === "home" ? { ...common, method: "home" } : { ...common, method: "agency", agencyIds: agencies.filter(agency => agency.courierId === option.courierId).map(agency => agency.id) };
}

export function parseDeliveryZonesResponse(state: DeliveryZonesState) {
  return deliveryZonesSchema.safeParse({ ...state, zones: state.zones.map(zone => ({ ...zone, options: zone.options.map(option => toOptionContract(option, state.agencies)) })),
    agencies: state.agencies.map(agency => ({ id: agency.id, courierId: agency.courierId, name: agency.name, address: agency.address,
      location: peruDeliveryDistrict(agency.districtCode), enabled: agency.enabled && agency.courierEnabled })) });
}

export function toDeliveryZonesResponse(state: DeliveryZonesState) {
  const parsed = parseDeliveryZonesResponse(state);
  if (!parsed.success) throw parsed.error;
  return parsed.data;
}
