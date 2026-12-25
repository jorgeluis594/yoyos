import { deliveryOptionsSchema, type DeliveryOptionsResponse } from "@shared/contracts/delivery-settings";
import type { DeliveryOptionsState } from "@core/src/features/delivery-settings/application/delivery-options";

/** Keeps only the fields of the contract: the stored option also carries what installed apps and the engine need. */
export function toDeliveryOptionsResponse(state: DeliveryOptionsState): DeliveryOptionsResponse {
  return deliveryOptionsSchema.parse({ ...state, zones: state.zones.map(zone => ({ id: zone.id, name: zone.name, enabled: zone.enabled,
    departmentCodes: zone.departmentCodes, provinceCodes: zone.provinceCodes, districtCodes: zone.districtCodes,
    options: zone.options.map(option => ({ id: option.id, method: option.method, name: option.name, enabled: option.enabled, price: option.price,
      deliveryPayment: option.deliveryPayment, extraFee: option.extraFee, dispatch: option.dispatch,
      ...(option.method === "agency" ? { courierId: option.courierId } : {}) })) })) });
}
