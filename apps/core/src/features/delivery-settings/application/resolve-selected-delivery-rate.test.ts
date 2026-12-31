import type { DistrictCode } from "@shared/locations";
import { peruPlaces } from "@shared/countries/peru/places";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { resolveSelectedDeliveryRate } from "@core/src/features/delivery-settings/application/resolve-selected-delivery-rate";
import { initialDeliverySettings } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { Courier } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { parseDeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import { buildQuotationWithRates, parseQuotationCompanyId, type DeliveryConfiguration } from "@core/src/features/delivery-settings/domain/quotation";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function fixture() {
  const other = parseQuotationCompanyId(id(99));
  if (!other.success) throw new Error(other.error.message);
  const parsed = parseDeliveryZone({ id: id(1), name: "Zone", enabled: true, districtCodes: ["150122"],
    options: [{ id: id(5), method: "home", name: "Standard", enabled: true, price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null }] }, "PEN", peruPlaces);
  if (!parsed.success) throw new Error(parsed.error.message);
  const zone = parsed.data;
  const settings = { ...initialDeliverySettings(), home: { enabled: true }, version: 2 };
  const configuration: { -readonly [K in keyof DeliveryConfiguration]: DeliveryConfiguration[K] } = { locations: peruPlaces, currency: "PEN" as const, settings, zones: [zone], agencies: [] };
  const built = buildQuotationWithRates({ id: id(2), companyId: id(3), createdAt: new Date(), destination: { country: "PE", districtCode: "150122" },
    configuration, rateIds: [id(4)] });
  if (!built.success) throw new Error(built.error.message);
  const value = { quotation: built.data.quotation, rate: built.data.rates[0].rate };
  const input = { companyId: value.rate.companyId, rateId: value.rate.id, districtCode: value.rate.districtCode, method: "home" as const };
  const deps = { readConfigurationForShare: vi.fn(async () => ok(configuration)), findRateWithQuotation: vi.fn(async () => ok(value)), clock: () => new Date("2026-12-24T15:00:00Z") };
  return { input, value, zone, configuration, deps, otherCompany: other.data };
}

test("selected rate preserves its snapshot version across unrelated configuration changes", async () => {
  const f = fixture();
  f.configuration.settings = { ...f.configuration.settings, version: 9 };
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toEqual(ok({ quotationId: f.value.quotation.id, rateId: f.input.rateId,
    price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, settingsVersion: 2, dispatch: null, method: "home", optionId: f.zone.options[0].id, zoneId: f.zone.id,
    destination: peruPlaces.deliveryDistrict("150122" as DistrictCode)! }));
});

test("price changes return currentPrice without modifying the generated rate", async () => {
  const f = fixture();
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], price: { amount: 10, currency: "PEN" } }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: false, error: { code: "TOTAL_CHANGED", currentPrice: { amount: 10, currency: "PEN" } } });
  expect(f.value.rate.price?.amount).toBe(8);
});

test("rejects a selected rate whose paid-at-destination flag no longer matches the option as unavailable", async () => {
  const f = fixture();
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], deliveryPayment: "at_destination", extraFee: null }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
});

test("missing or incompatible rates and disabled coverage have the same private error", async () => {
  const f = fixture();
  const unavailable = { success: false, error: { code: "RATE_UNAVAILABLE" } };
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, findRateWithQuotation: async () => ok(null) })).toMatchObject(unavailable);
  for (const rate of [{ ...f.value.rate, companyId: f.otherCompany }, { ...f.value.rate, method: "agency" as const },
    { ...f.value.rate, districtCode: "040110" as typeof f.input.districtCode }, { ...f.value.rate, price: { amount: 8, currency: "USD" as const } }]) {
    expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, findRateWithQuotation: async () => ok({ ...f.value, rate }) })).toMatchObject(unavailable);
  }
  for (const zones of [[], [{ ...f.zone, enabled: false }], [{ ...f.zone, options: [{ ...f.zone.options[0], enabled: false }] }], [{ ...f.zone, districtCodes: ["040110" as typeof f.input.districtCode] as const }]]) {
    expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, readConfigurationForShare: async () => ok({ ...f.configuration, zones }) })).toMatchObject(unavailable);
  }
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, readConfigurationForShare: async () => ok({ ...f.configuration,
    settings: { ...f.configuration.settings, home: { enabled: false } } }) })).toMatchObject(unavailable);
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, findRateWithQuotation: async () => ok({ ...f.value,
    quotation: { ...f.value.quotation, companyId: f.otherCompany } }) })).toMatchObject(unavailable);
});

test("storage failures remain technical failures and stop subsequent reads", async () => {
  const f = fixture();
  const failure = err({ code: "SERVICE_UNAVAILABLE" as const, message: "Unavailable" });
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, readConfigurationForShare: async () => failure })).toEqual(failure);
  expect(f.deps.findRateWithQuotation).not.toHaveBeenCalled();
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, findRateWithQuotation: async () => failure })).toEqual(failure);
});

test("agency rates require agency delivery, an enabled courier and an eligible associated agency", async () => {
  const f = fixture();
  const agencyId = id(70);
  const catalogId = id(61) as unknown as Courier["catalogId"];
  const option = { ...f.zone.options[0], method: "agency" as const, courierId: catalogId };
  const agency = { id: agencyId as unknown as DeliveryAgencyId, courierId: catalogId, name: "Agency", address: "Street",
    districtCode: "150122" as typeof f.input.districtCode, enabled: true, courierEnabled: true };
  const courier: Courier = { id: id(60) as Courier["id"], catalogId, name: "Courier", enabled: true, catalogEnabled: true };
  const input = { ...f.input, method: "agency" as const, agencyId: agencyId as unknown as DeliveryAgencyId };
  const value = { ...f.value, rate: { ...f.value.rate, method: "agency" as const } };
  const configuration: DeliveryConfiguration = { ...f.configuration, zones: [{ ...f.zone, options: [option] }], agencies: [agency],
    settings: { ...f.configuration.settings, agency: { enabled: true }, couriers: [courier] } };
  const deps = { ...f.deps, readConfigurationForShare: async () => ok(configuration), findRateWithQuotation: async () => ok(value) };
  expect(await resolveSelectedDeliveryRate(input, deps)).toEqual(ok({ quotationId: f.value.quotation.id, rateId: f.input.rateId, optionId: option.id, zoneId: f.zone.id,
    price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, settingsVersion: 2, dispatch: null, method: "agency", courier: { id: courier.id, name: "Courier" },
    destination: peruPlaces.deliveryDistrict("150122" as DistrictCode)!,
    agency: { id: agency.id, name: "Agency", address: "Street", location: peruPlaces.deliveryDistrict("150122" as DistrictCode)! } }));
  // An agency that is not one of the courier's is unavailable.
  expect(await resolveSelectedDeliveryRate({ ...input, agencyId: id(71) as unknown as DeliveryAgencyId }, deps)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
  // A vanished agency wins over a price change: the buyer must pick again, not just accept a new total.
  expect(await resolveSelectedDeliveryRate(input, { ...deps, readConfigurationForShare: async () => ok({ ...configuration, agencies: [],
    zones: [{ ...configuration.zones[0], options: [{ ...option, price: { amount: 9, currency: "PEN" } }] }] }) })).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
  for (const change of [{ settings: { ...configuration.settings, couriers: [{ ...courier, catalogEnabled: false }] } }, { agencies: [] }, { agencies: [{ ...agency, enabled: false }] }, { agencies: [{ ...agency, courierEnabled: false }] },
    { settings: { ...configuration.settings, agency: { enabled: false } } }]) {
    expect(await resolveSelectedDeliveryRate(input, { ...deps, readConfigurationForShare: async () => ok({ ...configuration, ...change }) }))
      .toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
  }
});

test("a rate with an agency outside the nearest level is unavailable", async () => {
  const f = fixture();
  const catalogId = id(61) as unknown as Courier["catalogId"];
  const agency = (value: number, districtCode: string) => ({ id: id(value) as unknown as DeliveryAgencyId, courierId: catalogId, name: "Agency", address: "Street",
    districtCode: districtCode as typeof f.input.districtCode, enabled: true, courierEnabled: true });
  const courier: Courier = { id: id(60) as Courier["id"], catalogId, name: "Courier", enabled: true, catalogEnabled: true };
  const configuration: DeliveryConfiguration = { ...f.configuration, zones: [{ ...f.zone, options: [{ ...f.zone.options[0], method: "agency", courierId: catalogId }] }],
    agencies: [agency(70, "150122"), agency(71, "150141")], settings: { ...f.configuration.settings, agency: { enabled: true }, couriers: [courier] } };
  const deps = { ...f.deps, readConfigurationForShare: async () => ok(configuration),
    findRateWithQuotation: async () => ok({ ...f.value, rate: { ...f.value.rate, method: "agency" as const } }) };
  const chosen = (agencyId: number) => resolveSelectedDeliveryRate({ ...f.input, method: "agency", agencyId: id(agencyId) as unknown as DeliveryAgencyId }, deps);
  expect(await chosen(70)).toMatchObject({ success: true });
  expect(await chosen(71)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
});

test("rejects a selected rate whose fee amount or payment differs from the current option", async () => {
  const quoted = { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment: "prepaid" as const };
  for (const current of [null, { ...quoted, amount: { amount: 6, currency: "PEN" as const } }, { ...quoted, payment: "at_destination" as const }]) {
    const f = fixture();
    f.value.rate = { ...f.value.rate, extraFee: quoted };
    f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], extraFee: current }] }];
    expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
  }
  const f = fixture();
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], extraFee: quoted }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
});

test("accepts a selected rate whose fee only changed its name and keeps the quoted name", async () => {
  const f = fixture();
  const quoted = { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment: "prepaid" as const };
  f.value.rate = { ...f.value.rate, extraFee: quoted };
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], extraFee: { ...quoted, name: "Gestión" } }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: true, data: { extraFee: quoted } });
});

test("rejects a rate without price when the option now has a price as RATE_UNAVAILABLE", async () => {
  const f = fixture();
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], deliveryPayment: "at_destination", price: null }] }];
  f.value.rate = { ...f.value.rate, deliveryPayment: "at_destination", price: null };
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], deliveryPayment: "at_destination", price: { amount: 15, currency: "PEN" } }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
});

test("rejects a priced rate when the option lost its price as RATE_UNAVAILABLE", async () => {
  const f = fixture();
  f.value.rate = { ...f.value.rate, deliveryPayment: "at_destination" };
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], deliveryPayment: "at_destination", price: null }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: false, error: { code: "RATE_UNAVAILABLE" } });
});

test("resolves a rate and an option that both have no price", async () => {
  const f = fixture();
  f.value.rate = { ...f.value.rate, deliveryPayment: "at_destination", price: null };
  f.configuration.zones = [{ ...f.zone, options: [{ ...f.zone.options[0], deliveryPayment: "at_destination", price: null }] }];
  expect(await resolveSelectedDeliveryRate(f.input, f.deps)).toMatchObject({ success: true, data: { price: null, deliveryPayment: "at_destination" } });
});

test("a rate keeps its quoted transit time when the option changed it", async () => {
  const f = fixture();
  const withPlan = (transitDays: 2 | 5) => async () => ok({ ...f.configuration,
    zones: [{ ...f.zone, options: [{ ...f.zone.options[0], dispatch: { weekdays: [2, 4] as const, transitDays } }] }] });
  const quoted = { ...f.value, rate: { ...f.value.rate, transitDays: 2 as const } };
  const days = ["2026-12-29", "2026-12-31", "2027-01-05", "2027-01-07"];
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, readConfigurationForShare: withPlan(5), findRateWithQuotation: async () => ok(quoted) }))
    .toMatchObject({ success: true, data: { dispatch: { days, transitDays: 2 } } });
  // A rate quoted before the option had days takes the current transit time.
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, readConfigurationForShare: withPlan(5) }))
    .toMatchObject({ success: true, data: { dispatch: { days, transitDays: 5 } } });
  // An option that stopped having days offers none, whatever was quoted.
  expect(await resolveSelectedDeliveryRate(f.input, { ...f.deps, findRateWithQuotation: async () => ok(quoted) }))
    .toMatchObject({ success: true, data: { dispatch: null } });
});
