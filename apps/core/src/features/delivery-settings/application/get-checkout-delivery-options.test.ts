import { peruPlaces } from "@shared/countries/peru/places";
import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { initialDeliverySettings, type Courier } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { parseDeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { CoverageConfiguration } from "@core/src/features/delivery-settings/domain/quotation";
import { getCheckoutDeliveryOptions } from "@core/src/features/delivery-settings/application/get-checkout-delivery-options";

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const companyId = id(1) as CompanyId;
const courier = { id: id(50), catalogId: id(51), name: "Courier", enabled: true, catalogEnabled: true } as unknown as Courier;
const configuration = (withAgency: boolean): CoverageConfiguration => {
  const zone = parseDeliveryZone({ id: id(2), name: "Zone", enabled: true, districtCodes: ["150122"], options: [
    { id: id(3), method: "agency", name: "Agency", enabled: true, price: { amount: 5, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, courierId: courier.catalogId }] }, "PEN", peruPlaces);
  if (!zone.success) throw new Error(zone.error.message);
  return { locations: peruPlaces, currency: "PEN", settings: { ...initialDeliverySettings(), version: 4, agency: { enabled: true }, couriers: [courier] },
    zones: [zone.data], courierDepartments: withAgency ? [{ courierId: courier.catalogId, departmentCodes: ["15"] }] : [] };
};

test("checkout delivery options return settings and per-method coverage from the shared configuration read", async () => {
  for (const withAgency of [true, false]) {
    const config = configuration(withAgency);
    const result = await getCheckoutDeliveryOptions({ companyId }, { readCoverageForShare: async id => { expect(id).toBe(companyId); return ok(config); } });
    expect(result).toEqual(ok({ settings: config.settings, country: "PE", coverage: { home: null,
      agency: withAgency ? { departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] } : null } }));
  }
});

test("propagates an unavailable configuration read without inventing coverage", async () => {
  const failure = err({ code: "SERVICE_UNAVAILABLE" as const, message: "down" });
  expect(await getCheckoutDeliveryOptions({ companyId }, { readCoverageForShare: async () => failure })).toEqual(failure);
});
