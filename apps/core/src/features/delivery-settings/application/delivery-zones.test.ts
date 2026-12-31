import { peruPlaces } from "@shared/countries/peru/places";
import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { initialDeliverySettings, type CourierCatalogId, type CourierCode, type CourierId } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { parseDeliveryZone, type DeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import { getDeliveryZones, saveDeliveryZones, type SaveDeliveryZonesDependencies } from "@core/src/features/delivery-settings/application/delivery-zones";
import type { DeliveryAgency } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryConfiguration } from "@core/src/features/delivery-settings/domain/quotation";

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const context = { companyId: id(1), userId: "seller" };
const price = (amount: number) => ({ amount, currency: "PEN" as const });
const fields = { name: " Nearby ", enabled: true, districtCodes: ["150122"] };
const newOption = { kind: "new" as const, method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null };
function zone(value: number): DeliveryZone {
  const result = parseDeliveryZone({ id: id(value), name: "Nearby", enabled: true, districtCodes: ["150122"],
    options: [{ id: id(value + 100), method: "home", name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null }] }, "PEN", peruPlaces);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
const initial = (): DeliveryConfiguration => ({ locations: peruPlaces, currency: "PEN", settings: initialDeliverySettings(), zones: [], agencies: [] });
function repository(configuration = initial()) {
  let stored = configuration;
  let sequence = 10;
  const deps: SaveDeliveryZonesDependencies = {
    transaction: async (_companyId, work) => work(), readForUpdate: async () => ok(stored),
    generateZoneId: () => id(sequence++), generateOptionId: () => id(sequence++), generateCourierId: () => id(sequence++) as CourierId,
    readCourierCatalog: async () => ok([{ id: id(500) as CourierCatalogId, code: "shalom" as CourierCode, name: "Shalom", enabled: true }]),
    saveSettings: async (_companyId, settings) => { stored = { ...stored, settings }; return ok(null); },
    saveZones: async (_companyId, zones) => { stored = { ...stored, zones }; return ok(null); },
    readAgencies: async ids => ok(stored.agencies.filter(agency => ids.includes(agency.id))),
    readCourierAgencies: async courierIds => ok(stored.agencies.filter(agency => agency.enabled && courierIds.includes(agency.courierId))),
  };
  return { deps, read: () => stored };
}

test("initial zones are prepared with disabled methods, server identities and one shared version increment", async () => {
  const repo = repository();
  const result = await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [newOption] }] }, context, repo.deps);
  expect(result).toMatchObject({ success: true, data: { version: 1, home: { enabled: false }, agency: { enabled: false }, currency: "PEN",
    zones: [{ id: id(10), name: "Nearby", options: [{ id: id(11), zoneId: id(10), method: "home", name: "Standard", price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] } });
  expect(repo.read().settings).toEqual({ ...initialDeliverySettings(), version: 1 });
});

test("editing zones preserves couriers and pickup point while returning every zone in one write", async () => {
  const config: DeliveryConfiguration = { ...initial(), zones: [zone(2), zone(3)], settings: { ...initialDeliverySettings(), version: 5,
    home: { enabled: true }, store: { enabled: true, pickupPoint: { name: "Shop", address: "Street", instructions: null } } } };
  const repo = repository(config);
  const retained = (value: number, enabled: boolean) => ({ kind: "existing" as const, id: id(value), ...fields, enabled, options: [
    { kind: "existing" as const, id: id(value + 100), method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null }] });
  const result = await saveDeliveryZones({ expectedVersion: 5, zones: [retained(2, false), retained(3, true)] }, context, repo.deps);
  expect(result).toMatchObject({ success: true, data: { version: 6, zones: [{ id: id(2), enabled: false }, { id: id(3), enabled: true }] } });
  expect(repo.read().settings).toEqual({ ...config.settings, version: 6 });
});

test("stale versions, omitted zones or options and invalid prices reject without changing the configuration", async () => {
  const config = { ...initial(), settings: { ...initialDeliverySettings(), version: 2 }, zones: [zone(2)] };
  const existing = (options: unknown[]) => ({ kind: "existing" as const, id: id(2), ...fields, options: options as never });
  const option = { kind: "existing" as const, id: id(102), method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null };
  for (const input of [
    { expectedVersion: 1, zones: [existing([option])] },
    { expectedVersion: 2, zones: [] },
    { expectedVersion: 2, zones: [existing([])] },
    { expectedVersion: 2, zones: [existing([{ ...option, price: price(-1) }])] },
  ]) {
    const repo = repository(config);
    expect((await saveDeliveryZones(input, context, repo.deps)).success).toBe(false);
    expect(repo.read()).toEqual(config);
  }
  for (const expectedVersion of [-1, NaN, 1.5, 2147483647]) {
    const repo = repository();
    expect((await saveDeliveryZones({ expectedVersion, zones: [] }, context, repo.deps)).success).toBe(false);
    expect(repo.read()).toEqual(initial());
  }
});

test("configuration reads propagate storage errors and reject businesses outside the Peru pilot", async () => {
  expect(await getDeliveryZones(context, async () => ok(initial())))
    .toEqual(ok({ home: { enabled: false }, agency: { enabled: false }, version: 0, currency: "PEN", zones: [], agencies: [], locations: peruPlaces }));
  const failure = err({ code: "SERVICE_UNAVAILABLE" as const, message: "Database unavailable" });
  expect(await getDeliveryZones(context, async () => failure)).toEqual(failure);
  expect(await getDeliveryZones(context, async () => ok({ ...initial(), locations: null })))
    .toMatchObject({ success: false, error: { code: "UNSUPPORTED_COUNTRY" } });
  const repo = repository({ ...initial(), locations: null });
  expect(await saveDeliveryZones({ expectedVersion: 0, zones: [] }, context, repo.deps))
    .toMatchObject({ success: false, error: { code: "UNSUPPORTED_COUNTRY" } });
  expect(repo.read().settings.version).toBe(0);
});

const shalomId = id(500) as CourierCatalogId;
const olvaId = id(600) as CourierCatalogId;
const agency = (value: number, courierId: CourierCatalogId = shalomId, enabled = true) => ({ id: id(value), courierId, name: `Agency ${value}`, address: "Street",
  districtCode: "150122", enabled, courierEnabled: true }) as unknown as DeliveryAgency;
const agencyOption = (agencyIds: string[], enabled = true) => ({ kind: "new" as const, method: "agency" as const, name: "Shalom", enabled, price: price(5),
  deliveryPayment: "prepaid" as const, extraFee: null, agencyIds });
const savedZone = (agencyIds: string[], enabled = true) => ({ kind: "existing" as const, id: id(10), ...fields, options: [
  { ...agencyOption(agencyIds, enabled), kind: "existing" as const, id: id(11) }] });

test("the agencies an installed app sends only tell the courier, and the answer lists every active agency of it", async () => {
  const repo = repository({ ...initial(), agencies: [agency(60), agency(61, shalomId, false), agency(62), agency(63, olvaId)] });
  const saved = await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [agencyOption([id(61)])] }] }, context, repo.deps);
  expect(saved).toMatchObject({ success: true, data: { courierChangedCount: 0, agencies: [{ id: id(60) }, { id: id(62) }] } });
  expect(repo.read().zones[0].options[0]).toMatchObject({ method: "agency", courierId: shalomId });
  expect(repo.read().zones[0].options[0]).not.toHaveProperty("agencyIds");
});

test("sending no agencies keeps the courier and sending those of another one changes it", async () => {
  const repo = repository({ ...initial(), agencies: [agency(60), agency(63, olvaId)] });
  const catalog = async () => ok([{ id: shalomId, code: "shalom" as CourierCode, name: "Shalom", enabled: true },
    { id: olvaId, code: "olva" as CourierCode, name: "Olva Courier", enabled: true }]);
  const deps = { ...repo.deps, readCourierCatalog: catalog };
  await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [agencyOption([id(60)])] }] }, context, deps);
  expect(await saveDeliveryZones({ expectedVersion: 1, zones: [savedZone([])] }, context, deps))
    .toMatchObject({ success: true, data: { courierChangedCount: 0 } });
  expect(repo.read().zones[0].options[0]).toMatchObject({ courierId: shalomId });
  expect(await saveDeliveryZones({ expectedVersion: 2, zones: [savedZone([id(63)])] }, context, deps))
    .toMatchObject({ success: true, data: { courierChangedCount: 1 } });
  expect(repo.read().zones[0].options[0]).toMatchObject({ courierId: olvaId });
  // The courier that stopped being used keeps its company courier as it was.
  expect(repo.read().settings.couriers.map(courier => [courier.catalogId, courier.enabled])).toEqual([[shalomId, true], [olvaId, true]]);
});

test("unknown agencies, agencies of several couriers and a new option without any are refused without changes", async () => {
  const config = { ...initial(), agencies: [agency(60), agency(63, olvaId)] };
  for (const agencyIds of [[id(99)], [id(60), id(63)], [id(60), id(60)], []]) {
    const repo = repository(config);
    expect(await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [agencyOption(agencyIds)] }] }, context, repo.deps))
      .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "agencyIds" } });
    expect(repo.read()).toEqual(config);
  }
});

test("an option without courier cannot be turned on", async () => {
  const stored = parseDeliveryZone({ id: id(10), name: "Nearby", enabled: true, districtCodes: ["150122"], options: [
    { id: id(11), method: "agency", name: "Shalom", enabled: false, price: price(5), deliveryPayment: "prepaid", extraFee: null, courierId: null }] }, "PEN", peruPlaces);
  if (!stored.success) throw new Error(stored.error.message);
  const repo = repository({ ...initial(), zones: [stored.data], agencies: [agency(60)] });
  expect(await saveDeliveryZones({ expectedVersion: 0, zones: [savedZone([])] }, context, repo.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "agencyIds" } });
  expect(await saveDeliveryZones({ expectedVersion: 0, zones: [savedZone([], false)] }, context, repo.deps)).toMatchObject({ success: true });
  expect(await saveDeliveryZones({ expectedVersion: 1, zones: [savedZone([id(60)])] }, context, repo.deps)).toMatchObject({ success: true });
});

test("a courier gets its company courier when an option first uses it, also a turned off one, and one that is off is left as it is", async () => {
  const repo = repository({ ...initial(), agencies: [agency(60)] });
  expect(await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [agencyOption([id(60)], false)] }] }, context, repo.deps))
    .toMatchObject({ success: true });
  expect(repo.read().settings.couriers).toMatchObject([{ catalogId: shalomId, name: "Shalom", enabled: true }]);
  const off = { id: id(501) as CourierId, catalogId: shalomId, name: "Shalom", enabled: false, catalogEnabled: true };
  const again = repository({ ...initial(), settings: { ...initialDeliverySettings(), couriers: [off] }, agencies: [agency(60)] });
  const deps = { ...again.deps, readCourierCatalog: async () => { throw new Error("catalog read"); } };
  expect(await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [agencyOption([id(60)])] }] }, context, deps))
    .toMatchObject({ success: true });
  expect(again.read().settings.couriers).toEqual([off]);
});

test("saveDeliveryZones accepts an input without unit arrays as districts only", async () => {
  const repo = repository();
  const result = await saveDeliveryZones({ expectedVersion: 0, zones: [{ kind: "new", ...fields, options: [newOption] }] }, context, repo.deps);
  expect(result).toMatchObject({ success: true, data: { zones: [{ departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] }] } });
});
