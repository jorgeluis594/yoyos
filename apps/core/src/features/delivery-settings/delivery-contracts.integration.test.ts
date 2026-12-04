import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import type { PeruDistrictCode } from "@shared/peru-geography";
import type { DeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { CourierCatalogId } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { CompanyId } from "@shared/identity";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { deleteAgencies, insertAgency, seededCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const home = (name: string, amount = 8, enabled = true) => ({ kind: "new" as const, method: "home" as const, name, enabled, price: pen(amount) });
const agencyOption = (name: string, agencyIds: string[], amount = 5, enabled = true) =>
  ({ kind: "new" as const, method: "agency" as const, name, enabled, price: pen(amount), agencyIds });
const zone = (options: unknown[], overrides: Record<string, unknown> = {}) =>
  ({ kind: "new" as const, name: "Lima", enabled: true, districtCodes: ["150122"], options, ...overrides });
const keep = (value: DeliveryZone) => ({ kind: "existing" as const, id: value.id, name: value.name, enabled: value.enabled, districtCodes: value.districtCodes,
  options: value.options.map(({ id, name, enabled, price, ...rest }) => ({ kind: "existing" as const, id, name, enabled, price,
    ...(rest.method === "agency" ? { method: rest.method, agencyIds: [...rest.agencyIds] } : { method: rest.method }) })) });

async function shop(country = "PE") {
  const companyId = randomUUID() as CompanyId;
  const context = { companyId, userId: "seller" };
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  await run(() => prisma.company.create({ data: { id: companyId, name: "Delivery contract test", country } }));
  const saveZones = async (expectedVersion: number, zones: unknown) => deliverySettings.saveZones({ expectedVersion, zones: zones as never }, context);
  const saved = async (expectedVersion: number, zones: unknown[]) => {
    const result = await saveZones(expectedVersion, zones);
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  };
  const enableMethods = (expectedVersion: number, agency = true) => run(() => deliverySettings.save({ expectedVersion, home: { enabled: true }, agency: { enabled: agency },
    store: { enabled: false, pickupPoint: null } }, context));
  return { companyId, context, run, saveZones, saved, enableMethods, cleanup: () => run(async () => {
    await prisma.deliveryRate.deleteMany();
    await prisma.quotation.deleteMany();
    await prisma.deliveryOptionAgency.deleteMany();
    await prisma.deliveryOption.deleteMany();
    await prisma.deliveryZoneDepartment.deleteMany();
    await prisma.deliveryZoneProvince.deleteMany();
    await prisma.deliveryZoneDistrict.deleteMany();
    await prisma.deliveryZone.deleteMany();
    await prisma.companyCourier.deleteMany();
    await prisma.companyDeliverySettings.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  }) };
}

test("malformed zone payloads are reported with the zone, option and field that failed", async () => {
  const s = await shop();
  try {
    await s.run(async () => {
      const zoneError = (field: string | undefined, index: number) => ({ success: false, error: { code: "INVALID_DELIVERY_ZONE", message: "Invalid delivery zones", field, index } });
      expect(await s.saveZones(0, [zone([home("A")]), zone([home("A")], { name: 5 })])).toEqual(zoneError("name", 1));
      expect(await s.saveZones(0, [zone([home("A")], { enabled: "yes" })])).toEqual(zoneError("enabled", 0));
      expect(await s.saveZones(0, [zone([home("A")], { districtCodes: "150122" })])).toEqual(zoneError("districtCodes", 0));
      const optionError = (index: number, optionIndex: number) => ({ success: false, error: { code: "INVALID_DELIVERY_OPTION", message: "Invalid delivery option", index, optionIndex } });
      expect(await s.saveZones(0, [zone([home("A")]), zone([home("A"), { ...home("B"), enabled: "yes" }])])).toEqual(optionError(1, 1));
      expect(await s.saveZones(0, [zone([{ ...home("A"), extra: true }])])).toEqual(optionError(0, 0));
      expect(await s.saveZones(0, [zone([{ kind: "new", method: "pickup" }])])).toEqual(optionError(0, 0));
      expect(await prisma.deliveryZone.count()).toBe(0);
    });
  } finally { await s.cleanup(); }
});

test("a zone or option that fails its own rules answers with the exact field, indexes and message", async () => {
  const s = await shop();
  try {
    await s.run(async () => {
      expect(await s.saveZones(0, [zone([home("A")]), zone([home("A")], { name: "   " })])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "name", index: 1,
        message: "A zone requires an identity, name and Peru departments, provinces or districts" } });
      expect(await s.saveZones(0, [zone([home("  ")])])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", index: 0, optionIndex: 0,
        message: "An option requires an identity, method, name and unique agencies" } });
      const duplicate = randomUUID();
      expect(await s.saveZones(0, [zone([home("A"), agencyOption("B", [duplicate, duplicate])])])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", index: 0, optionIndex: 1,
        message: "An option requires an identity, method, name and unique agencies" } });
      const priceMessage = "Delivery price must use the business currency and a nonnegative amount with at most two decimals within the order range";
      for (const price of [pen(-1), pen(1.234), { amount: 5, currency: "USD" }, { amount: 5 }, "free"]) {
        expect(await s.saveZones(0, [zone([home("A"), { ...home("B"), price }])])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "price", index: 0, optionIndex: 1, message: priceMessage } });
      }
      expect(await s.saveZones(0, [zone([home("Express"), home("express")])])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "name", index: 0, optionIndex: 1,
        message: "Option names must be unique within a zone" } });
      expect(await s.saveZones(0, [zone([home("Express")]), zone([home("Express")], { name: "Other", districtCodes: ["040110"] })])).toMatchObject({ success: true });
    });
  } finally { await s.cleanup(); }
});

test("saved zones keep their identities: unknown, repeated, moved or dropped zones and options are refused", async () => {
  const s = await shop();
  try {
    await s.run(async () => {
      const state = await s.saved(0, [zone([home("A"), home("B", 9)]), zone([home("C")], { name: "Arequipa", districtCodes: ["040110"] })]);
      const [first, second] = state.zones;
      const unknownZone = { success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "id", index: 0, message: "Zone identity does not match the current configuration" } };
      expect(await s.saveZones(1, [{ ...keep(first), id: randomUUID() }, keep(second)])).toEqual(unknownZone);
      expect(await s.saveZones(1, [keep(first), { ...keep(first), options: [] }, keep(second)])).toEqual({ success: false,
        error: { ...unknownZone.error, index: 1 } });
      expect(await s.saveZones(1, [keep(first)])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "zones", message: "Existing zones must be retained; disable a zone instead" } });
      const missingOption = { ...keep(first), options: keep(first).options.slice(0, 1) };
      expect(await s.saveZones(1, [missingOption, keep(second)])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "options", message: "Existing options must be retained; disable an option instead" } });
      const unknownOption = { ...keep(first), options: [{ ...keep(first).options[0], id: randomUUID() }, keep(first).options[1]] };
      expect(await s.saveZones(1, [unknownOption, keep(second)])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "id", index: 0, optionIndex: 0,
        message: "Option identity does not match the current configuration" } });
      const repeated = { ...keep(first), options: [keep(first).options[0], keep(first).options[0]] };
      expect(await s.saveZones(1, [repeated, keep(second)])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "id", index: 0, optionIndex: 1,
        message: "Option identity does not match the current configuration" } });
      const moved = { ...keep(second), options: [{ ...keep(first).options[0] }, ...keep(second).options] };
      expect(await s.saveZones(1, [{ ...keep(first), options: keep(first).options.slice(1) }, moved])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "id", index: 1, optionIndex: 0,
        message: "An existing option cannot change its zone or method" } });
      const switched = { ...keep(first), options: [{ ...keep(first).options[0], method: "agency", agencyIds: [] }, keep(first).options[1]] };
      expect(await s.saveZones(1, [switched, keep(second)])).toEqual({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "method", index: 0, optionIndex: 0,
        message: "An existing option cannot change its zone or method" } });
      expect(await deliverySettings.getZones(s.context)).toMatchObject({ success: true, data: { version: 1 } });
    });
  } finally { await s.cleanup(); }
});

test("agency options need real agencies of one courier, and a stored mixed option stays saveable until its agencies change", async () => {
  const s = await shop();
  const [shalom, olva] = await Promise.all([seededCourier("shalom"), seededCourier("olva")]);
  const [a, b, c] = await Promise.all([insertAgency({ courierId: shalom.id, name: "A" }), insertAgency({ courierId: shalom.id, name: "B" }), insertAgency({ courierId: olva.id, name: "C" })]);
  try {
    await s.run(async () => {
      await s.enableMethods(0);
      const fail = (message: string, optionIndex = 0) => ({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "agencyIds", index: 0, optionIndex, message } });
      expect(await s.saveZones(1, [zone([agencyOption("Ag", [a, randomUUID()])])])).toEqual(fail("An option's agencies must exist"));
      expect(await s.saveZones(1, [zone([home("H"), agencyOption("Ag", [])])])).toEqual(fail("A new agency option requires agencies", 1));
      expect(await s.saveZones(1, [zone([agencyOption("Ag", [a, c])])])).toEqual(fail("An option's agencies must belong to a single courier"));
      const state = await s.saved(1, [zone([agencyOption("Ag", [a, b])])]);
      const stored = state.zones[0];
      // A legacy option mixing couriers: written straight to the database, as stored before the single-courier rule.
      await prisma.deliveryOptionAgency.create({ data: { optionId: stored.options[0].id, agencyId: c, companyId: s.companyId } as never });
      const read = await deliverySettings.getZones(s.context);
      if (!read.success) throw new Error(read.error.message);
      const mixed = read.data.zones[0];
      expect(mixed.options[0]).toMatchObject({ method: "agency", agencyIds: expect.arrayContaining([a, b, c]) });
      expect(await s.saveZones(2, [keep(mixed)])).toMatchObject({ success: true });
      const reordered = { ...keep(mixed), options: [{ ...keep(mixed).options[0], agencyIds: [c, b, a] }] };
      expect(await s.saveZones(3, [reordered])).toMatchObject({ success: true });
      const smaller = { ...keep(mixed), options: [{ ...keep(mixed).options[0], agencyIds: [a, b] }] };
      expect(await s.saveZones(4, [smaller])).toMatchObject({ success: true });
      const grown = { ...keep(mixed), options: [{ ...keep(mixed).options[0], agencyIds: [a, b, c] }] };
      expect(await s.saveZones(5, [grown])).toEqual(fail("An option's agencies must belong to a single courier"));
      const swapped = { ...keep(mixed), options: [{ ...keep(mixed).options[0], agencyIds: [a, c] }] };
      expect(await s.saveZones(5, [swapped])).toEqual(fail("An option's agencies must belong to a single courier"));
    });
  } finally { await s.cleanup(); await deleteAgencies([a, b, c]); }
});

test("company couriers follow only the agencies of enabled options in enabled zones", async () => {
  const s = await shop();
  const shalom = await seededCourier("shalom");
  const [a, b] = await Promise.all([insertAgency({ courierId: shalom.id, name: "A" }), insertAgency({ courierId: shalom.id, name: "B" })]);
  const couriers = async () => {
    const current = await deliverySettings.get(s.context);
    if (!current.success) throw new Error(current.error.message);
    return current.data.couriers.map(courier => [courier.name, courier.enabled]);
  };
  try {
    await s.run(async () => {
      await s.enableMethods(0);
      const state = await s.saved(1, [zone([agencyOption("Off", [a], 5, false)])]);
      expect(await couriers()).toEqual([["Shalom", false]]);
      const withDisabledZone = await s.saved(2, [{ ...keep(state.zones[0]), enabled: false, options: [{ ...keep(state.zones[0]).options[0], enabled: true }] }]);
      expect(await couriers()).toEqual([["Shalom", false]]);
      await s.saved(3, [{ ...keep(withDisabledZone.zones[0]), enabled: true }]);
      expect(await couriers()).toEqual([["Shalom", true]]);
      await s.saved(4, [{ ...keep(withDisabledZone.zones[0]), enabled: true, options: [{ ...keep(withDisabledZone.zones[0]).options[0], agencyIds: [b], enabled: false }] }]);
      expect(await couriers()).toEqual([["Shalom", false]]);
    });
  } finally { await s.cleanup(); await deleteAgencies([a, b]); }
});

test("settings and zone saves refuse stale, exhausted and malformed versions with their exact errors", async () => {
  const s = await shop();
  try {
    await s.run(async () => {
      const settings = { home: { enabled: true }, agency: { enabled: false }, store: { enabled: false as const, pickupPoint: null } };
      const exhausted = { success: false, error: { code: "INVALID_DELIVERY_SETTINGS", message: "Settings version is exhausted" } };
      expect(await s.saveZones(2147483647, [zone([home("A")])])).toEqual(exhausted);
      expect(await deliverySettings.save({ expectedVersion: 2147483647, ...settings }, s.context)).toEqual(exhausted);
      const malformed = { success: false, error: { code: "INVALID_DELIVERY_SETTINGS", message: "Invalid delivery settings" } };
      expect(await s.saveZones(-1, [zone([home("A")])])).toEqual(malformed);
      expect(await deliverySettings.save({ expectedVersion: -1, ...settings }, s.context)).toEqual(malformed);
      const invalidAgency = { success: false, error: { code: "INVALID_DELIVERY_SETTINGS", message: "Invalid agency settings" } };
      expect(await deliverySettings.save({ expectedVersion: 0, ...settings, agency: undefined as never }, s.context)).toEqual(invalidAgency);
      expect(await deliverySettings.save({ expectedVersion: 0, ...settings, agency: { enabled: "yes" } as never }, s.context)).toEqual(invalidAgency);
      await s.saved(0, [zone([home("A")])]);
      const stale = { success: false, error: { code: "DELIVERY_SETTINGS_CONFLICT", reason: "stale_version", currentVersion: 1, message: "Settings changed since they were loaded" } };
      expect(await s.saveZones(0, [zone([home("A")])])).toEqual(stale);
      expect(await deliverySettings.save({ expectedVersion: 0, ...settings }, s.context)).toEqual(stale);
      expect(await deliverySettings.save({ expectedVersion: 1, ...settings, store: { enabled: true, pickupPoint: null as never } }, s.context)).toEqual(malformed);
    });
  } finally { await s.cleanup(); }
});

test("businesses outside Peru cannot read, save or quote delivery zones", async () => {
  const s = await shop("US");
  try {
    await s.run(async () => {
      const unsupported = { success: false, error: { code: "UNSUPPORTED_COUNTRY", message: "Delivery zones are available only for Peru businesses" } };
      expect(await deliverySettings.getZones(s.context)).toEqual(unsupported);
      expect(await s.saveZones(0, [zone([home("A")])])).toEqual(unsupported);
      expect(await deliverySettings.createQuotation({ companyId: s.companyId, country: "PE", districtCode: "150122", address: null, instructions: null })).toEqual(unsupported);
      expect(await deliverySettings.resolveSelectedDeliveryRate({ companyId: s.companyId, rateId: randomUUID() as never, method: "home", districtCode: "150122" as PeruDistrictCode }))
        .toEqual({ success: false, error: { code: "RATE_UNAVAILABLE", message: "Selected delivery rate is unavailable" } });
      expect(await prisma.quotation.count()).toBe(0);
    });
  } finally { await s.cleanup(); }
});

test("quotations validate their company and destination and answer home rates before agency rates, then cheapest first", async () => {
  const s = await shop();
  const shalom = await seededCourier("shalom");
  const agency = await insertAgency({ courierId: shalom.id, name: "Centro" });
  const quote = (overrides: Record<string, unknown> = {}) => deliverySettings.createQuotation({ companyId: s.companyId, country: "PE", districtCode: "150122",
    address: null, instructions: null, ...overrides } as never);
  try {
    await s.run(async () => {
      expect(await quote({ companyId: "not-a-uuid" })).toEqual({ success: false, error: { code: "INVALID_INPUT", message: "Invalid quotation company identity" } });
      const invalid = (field: string) => ({ success: false, error: { code: "INVALID_DESTINATION", message: "Invalid quotation destination", field } });
      expect(await quote({ address: "x".repeat(501) })).toEqual(invalid("address"));
      expect(await quote({ instructions: "x".repeat(1001) })).toEqual(invalid("instructions"));
      expect(await quote({ country: 5 })).toEqual(invalid("destination"));
      expect(await quote({ country: "US" })).toEqual({ success: false, error: { code: "UNSUPPORTED_COUNTRY", message: "Delivery zones are available only in Peru" } });
      expect(await quote({ districtCode: "999999" })).toMatchObject({ success: false, error: { code: "INVALID_DISTRICT", districtCode: "999999" } });
      await s.enableMethods(0);
      await s.saved(1, [zone([agencyOption("Agency", [agency], 1), home("Dear", 9), home("Cheap", 3)])]);
      const quotation = await quote({ address: " Calle 1 ", instructions: " Piso 2 " });
      if (!quotation.success) throw new Error(quotation.error.message);
      expect(quotation.data.quotation.destination).toEqual({ country: "PE", districtCode: "150122", address: "Calle 1", instructions: "Piso 2" });
      expect(quotation.data.rates.map(({ rate, name }) => [rate.method, name, rate.price.amount])).toEqual([["home", "Cheap", 3], ["home", "Dear", 9], ["agency", "Agency", 1]]);
      expect(await prisma.deliveryRate.count()).toBe(3);
    });
  } finally { await s.cleanup(); await deleteAgencies([agency]); }
});

test("a selected rate resolves only for the quoted method, district, agency and current price", async () => {
  const s = await shop();
  const other = await shop();
  const shalom = await seededCourier("shalom");
  const [agency, stranger] = await Promise.all([insertAgency({ courierId: shalom.id, name: "Centro" }), insertAgency({ courierId: shalom.id, name: "Lejos" })]);
  const unavailable = { success: false, error: { code: "RATE_UNAVAILABLE", message: "Selected delivery rate is unavailable" } };
  try {
    await s.run(async () => {
      await s.enableMethods(0);
      const state = await s.saved(1, [zone([home("Home", 8), agencyOption("Agency", [agency], 5)])]);
      const quotation = await deliverySettings.createQuotation({ companyId: s.companyId, country: "PE", districtCode: "150122", address: null, instructions: null });
      if (!quotation.success) throw new Error(quotation.error.message);
      const homeRate = quotation.data.rates.find(({ rate }) => rate.method === "home")!.rate;
      const agencyRate = quotation.data.rates.find(({ rate }) => rate.method === "agency")!.rate;
      const resolve = (input: Record<string, unknown>) => deliverySettings.resolveSelectedDeliveryRate({ companyId: s.companyId, districtCode: "150122", ...input } as never);
      expect(await resolve({ rateId: homeRate.id, method: "home" })).toMatchObject({ success: true, data: { method: "home", rateId: homeRate.id, optionId: homeRate.optionId, price: pen(8) } });
      expect(await resolve({ rateId: agencyRate.id, method: "agency", agencyId: agency })).toMatchObject({ success: true,
        data: { method: "agency", price: pen(5), courier: { name: "Shalom" }, agency: { id: agency, name: "Centro", districtCode: "150122" } } });
      expect(await resolve({ rateId: homeRate.id, method: "agency", agencyId: agency })).toEqual(unavailable);
      expect(await resolve({ rateId: agencyRate.id, method: "home" })).toEqual(unavailable);
      expect(await resolve({ rateId: agencyRate.id, method: "agency", agencyId: stranger })).toEqual(unavailable);
      expect(await resolve({ rateId: homeRate.id, method: "home", districtCode: "040110" })).toEqual(unavailable);
      expect(await resolve({ rateId: randomUUID(), method: "home" })).toEqual(unavailable);
      expect(await other.run(() => deliverySettings.resolveSelectedDeliveryRate({ companyId: other.companyId, rateId: homeRate.id, method: "home", districtCode: "150122" as PeruDistrictCode }))).toEqual(unavailable);
      // A price change is reported with the current price, but a vanished agency wins over it.
      const [stored] = state.zones;
      const repriced = { ...keep(stored), options: [{ ...keep(stored).options[0], price: pen(12) }, keep(stored).options[1]] };
      await s.saved(2, [repriced]);
      expect(await resolve({ rateId: homeRate.id, method: "home" })).toEqual({ success: false, error: { code: "TOTAL_CHANGED", message: "Delivery price changed", currentPrice: pen(12) } });
      expect(await resolve({ rateId: agencyRate.id, method: "agency", agencyId: agency })).toMatchObject({ success: true });
      const gone = { ...keep(stored), options: [{ ...repriced.options[0], enabled: false }, { ...keep(stored).options[1], price: pen(7), agencyIds: [stranger] }] };
      await s.saved(3, [gone]);
      expect(await resolve({ rateId: homeRate.id, method: "home" })).toEqual(unavailable);
      expect(await resolve({ rateId: agencyRate.id, method: "agency", agencyId: agency })).toEqual(unavailable);
    });
  } finally { await Promise.all([s.cleanup(), other.cleanup()]); await deleteAgencies([agency, stranger]); }
});

test("the courier and agency catalogs list couriers without their flags and refuse unknown couriers", async () => {
  const s = await shop();
  const shalom = await seededCourier("shalom");
  try {
    await s.run(async () => {
      const catalog = await deliverySettings.getCourierCatalog(s.context);
      if (!catalog.success) throw new Error(catalog.error.message);
      expect(catalog.data).toContainEqual({ id: shalom.id, code: "shalom", name: shalom.name });
      for (const entry of catalog.data) expect(Object.keys(entry).sort()).toEqual(["code", "id", "name"]);
      expect(await deliverySettings.getAgencyCatalog(randomUUID() as CourierCatalogId, s.context)).toEqual({ success: false, error: { code: "NOT_FOUND", message: "Courier not found" } });
      expect(await deliverySettings.getAgencyCatalog(shalom.id as CourierCatalogId, s.context)).toMatchObject({ success: true });
    });
  } finally { await s.cleanup(); }
});
