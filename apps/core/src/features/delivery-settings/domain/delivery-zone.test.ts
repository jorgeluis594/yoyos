import { peruPlaces } from "@shared/countries/peru/places";
import { expect, test } from "vitest";
import type { Courier } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { DeliveryAgency } from "@core/src/features/delivery-settings/domain/delivery-agency";
import { parseDeliveryZone, prepareDeliveryZones, type DeliveryZone, type DeliveryZoneInput, type PrepareDeliveryZonesContext } from "@core/src/features/delivery-settings/domain/delivery-zone";

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const price = (amount: number) => ({ amount, currency: "PEN" as const });
const homeOption = (value: number, name = "Standard", amount = 8) => ({ id: id(value), method: "home" as const, name, enabled: true, price: price(amount), deliveryPayment: "prepaid" as const, extraFee: null });
const zoneValue = (value: number, options: readonly unknown[] = [homeOption(value + 100)]) =>
  ({ id: id(value), name: " Nearby ", enabled: true, districtCodes: ["150122"], options });
const zone = (value: number, options?: readonly unknown[]) => {
  const parsed = parseDeliveryZone(zoneValue(value, options), "PEN", peruPlaces);
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data;
};
const courier = { id: id(60), catalogId: id(61), name: "Shalom", enabled: true, catalogEnabled: true } as unknown as Courier;
const agency = (courierId = courier.catalogId) => ({ id: id(70), courierId, name: "Agency", address: "Street", districtCode: "150122",
  enabled: true, courierEnabled: true }) as unknown as DeliveryAgency;
let sequence = 200;
const context = (overrides: Partial<PrepareDeliveryZonesContext> = {}): PrepareDeliveryZonesContext => ({
  current: [], agencies: [], currency: "PEN", locations: peruPlaces,
  generateZoneId: () => id(sequence++), generateOptionId: () => id(sequence++), ...overrides,
});
const fields = { name: "Nearby", enabled: true, districtCodes: ["150122"] };
const newHome = { kind: "new" as const, method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null };

test("zones normalize names and allow districts across provinces; options carry method, name and explicit zero prices", () => {
  expect(parseDeliveryZone({ ...zoneValue(1, [homeOption(2, " Free ", 0)]), districtCodes: ["150122", "040110"] }, "PEN", peruPlaces))
    .toMatchObject({ success: true, data: { name: "Nearby", districtCodes: ["150122", "040110"],
      options: [{ id: id(2), zoneId: id(1), method: "home", name: "Free", price: { amount: 0, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] } });
  expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), method: "agency", courierId: id(61) }]), "PEN", peruPlaces))
    .toMatchObject({ success: true, data: { options: [{ method: "agency", courierId: id(61) }] } });
  expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), method: "agency" }]), "PEN", peruPlaces))
    .toMatchObject({ success: true, data: { options: [{ method: "agency", courierId: null }] } });
});

test("zone and option parsing rejects invalid names, districts, methods, prices and couriers", () => {
  for (const change of [{ id: "bad" }, { name: " " }, { name: "n".repeat(121) }, { districtCodes: [] }, { districtCodes: ["999999"] },
    { districtCodes: ["150122", "150122"] }, { enabled: "true" }, { companyId: id(1) }, { price: price(8), deliveryPayment: "prepaid" as const, extraFee: null }, { method: "home" }]) {
    expect(parseDeliveryZone({ ...zoneValue(1), ...change }, "PEN", peruPlaces)).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_ZONE" } });
  }
  for (const change of [{ method: "store" }, { name: " " }, { enabled: "yes" }, { courierId: id(61) }, { id: "bad" }]) {
    expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), ...change }]), "PEN", peruPlaces))
      .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", optionIndex: 0 } });
  }
  expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), method: "agency", agencyIds: [id(70)] }]), "PEN", peruPlaces).success).toBe(false);
  for (const value of [null, { amount: 8.001, currency: "PEN" }, { amount: 8, currency: "USD" }, { amount: -1, currency: "PEN" }]) {
    expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), price: value }]), "PEN", peruPlaces))
      .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "price", optionIndex: 0 } });
  }
});

test("saving retains every zone and option, generates server identities and keeps input order", () => {
  const current = [zone(1, [homeOption(2)]), zone(3, [homeOption(4)])];
  const input: DeliveryZoneInput[] = [
    { kind: "existing", id: id(3), ...fields, enabled: false, options: [{ kind: "existing", id: id(4), method: "home", name: "Renamed", enabled: false, price: price(9), deliveryPayment: "prepaid" as const, extraFee: null }] },
    { kind: "existing", id: id(1), ...fields, options: [{ kind: "existing", id: id(2), method: "home", name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null }, { ...newHome, name: "Express" }] },
    { kind: "new", ...fields, options: [] },
  ];
  const result = prepareDeliveryZones(input, context({ current, generateZoneId: () => id(90), generateOptionId: () => id(91) }));
  expect(result).toMatchObject({ success: true, data: [
    { id: id(3), enabled: false, options: [{ id: id(4), zoneId: id(3), name: "Renamed", enabled: false, price: { amount: 9, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] },
    { id: id(1), options: [{ id: id(2) }, { id: id(91), zoneId: id(1), method: "home", name: "Express" }] },
    { id: id(90), options: [] },
  ] });
});

test("existing zones and options cannot be omitted, repeated or referenced by a foreign identity", () => {
  const current = [zone(1, [homeOption(2)])];
  const keep = { kind: "existing" as const, id: id(2), method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null };
  const existing = (options: readonly (typeof keep)[]) => ({ kind: "existing" as const, id: id(1), ...fields, options });
  expect(prepareDeliveryZones([], context({ current }))).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "zones" } });
  expect(prepareDeliveryZones([existing([])], context({ current }))).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "options" } });
  expect(prepareDeliveryZones([existing([keep, keep])], context({ current })))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "id", index: 0, optionIndex: 1 } });
  expect(prepareDeliveryZones([existing([{ ...keep, id: id(9) }])], context({ current })))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "id", index: 0, optionIndex: 0 } });
  expect(prepareDeliveryZones([existing([keep]), existing([])], context({ current })))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "id", index: 1 } });
});

test("an existing option cannot move to another zone or change its method", () => {
  const current = [zone(1, [homeOption(2)]), zone(3, [])];
  const moved = { kind: "existing" as const, id: id(2), method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null };
  expect(prepareDeliveryZones([{ kind: "existing", id: id(1), ...fields, options: [] },
    { kind: "existing", id: id(3), ...fields, options: [moved] }], context({ current })))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "id", index: 1, optionIndex: 0 } });
  expect(prepareDeliveryZones([{ kind: "existing", id: id(1), ...fields, options: [{ ...moved, method: "agency", agencyIds: [] }] },
    { kind: "existing", id: id(3), ...fields, options: [] }], context({ current })))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "method", index: 0, optionIndex: 0 } });
});

test("option names are unique per zone ignoring case, but may repeat across zones", () => {
  const duplicated = prepareDeliveryZones([{ kind: "new", ...fields, options: [newHome, { ...newHome, name: " STANDARD " }] }], context());
  expect(duplicated).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "name", index: 0, optionIndex: 1 } });
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [newHome] }, { kind: "new", ...fields, options: [newHome] }], context()).success).toBe(true);
});

test("prices must use the business currency and report their option row", () => {
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [newHome, { ...newHome, name: "Other", price: { amount: 8, currency: "USD" }, deliveryPayment: "prepaid" as const, extraFee: null }] }], context()))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "price", index: 0, optionIndex: 1 } });
  expect(prepareDeliveryZones([{ kind: "new", ...fields, districtCodes: ["150122", "150122"], options: [] }], context()))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "districtCodes", index: 0 } });
});

test("agency options accept only catalog agencies of a single courier, including disabled ones, and new ones require agencies", () => {
  const input = (agencyIds: string[]): DeliveryZoneInput[] => [{ kind: "new", ...fields,
    options: [{ kind: "new", method: "agency", name: "Agency", enabled: true, price: price(10), deliveryPayment: "prepaid" as const, extraFee: null, agencyIds }] }];
  expect(prepareDeliveryZones(input([]), context())).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "agencyIds", optionIndex: 0 } });
  expect(prepareDeliveryZones(input([id(70)]), context())).toMatchObject({ success: false, error: { field: "agencyIds", optionIndex: 0 } });
  expect(prepareDeliveryZones(input([id(70)]), context({ agencies: [agency()] })).success).toBe(true);
  expect(prepareDeliveryZones(input([id(70)]), context({ agencies: [{ ...agency(), enabled: false }] })).success).toBe(true);
  expect(prepareDeliveryZones(input([id(70), id(70)]), context({ agencies: [agency()] })).success).toBe(false);
  const other = { ...agency(id(62) as typeof courier.catalogId), id: id(71) } as unknown as DeliveryAgency;
  expect(prepareDeliveryZones(input([id(70), id(71)]), context({ agencies: [agency(), other] })))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "agencyIds", optionIndex: 0 } });
});

test("an existing agency option takes the courier of the agencies sent and keeps its own without any", () => {
  const otherId = id(62) as typeof courier.catalogId;
  const other = { ...agency(otherId), id: id(71) } as unknown as DeliveryAgency;
  const current = [zone(1, [{ ...homeOption(2), method: "agency", courierId: courier.catalogId }])];
  const input = (agencyIds: string[]): DeliveryZoneInput[] => [{ kind: "existing", id: id(1), ...fields,
    options: [{ kind: "existing", id: id(2), method: "agency", name: "Agency", enabled: true, price: price(10), deliveryPayment: "prepaid" as const, extraFee: null, agencyIds }] }];
  const saved = (agencyIds: string[]) => prepareDeliveryZones(input(agencyIds), context({ current, agencies: [agency(), other] }));
  expect(saved([])).toMatchObject({ success: true, data: [{ options: [{ courierId: courier.catalogId }] }] });
  expect(saved([id(71)])).toMatchObject({ success: true, data: [{ options: [{ courierId: otherId }] }] });
  expect(saved([id(70), id(71)])).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "agencyIds", index: 0, optionIndex: 0 } });
});

test("generated identities must be valid and unique across the configuration", () => {
  const current: DeliveryZone[] = [zone(1, [homeOption(2)])];
  const retained = { kind: "existing" as const, id: id(1), ...fields, options: [{ kind: "existing" as const, id: id(2), method: "home" as const, name: "Standard", enabled: true, price: price(8), deliveryPayment: "prepaid" as const, extraFee: null }] };
  for (const generated of ["bad", id(1)]) {
    expect(prepareDeliveryZones([retained, { kind: "new", ...fields, options: [] }], context({ current, generateZoneId: () => generated })).success).toBe(false);
  }
  for (const generated of ["bad", id(2)]) {
    expect(prepareDeliveryZones([{ ...retained, options: [...retained.options, { ...newHome, name: "Express" }] }], context({ current, generateOptionId: () => generated })).success).toBe(false);
  }
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [newHome, { ...newHome, name: "Other" }] }], context({ generateOptionId: () => id(300) })).success).toBe(false);
});

test("parseDeliveryZone accepts a zone with only whole departments", () => {
  expect(parseDeliveryZone({ ...zoneValue(1), departmentCodes: ["04", "08"], provinceCodes: [], districtCodes: [] }, "PEN", peruPlaces))
    .toMatchObject({ success: true, data: { departmentCodes: ["04", "08"], provinceCodes: [], districtCodes: [] } });
});

test("prepareDeliveryZones reports the index and field of a non-canonical selection", () => {
  const zones = (extra: object) => [{ kind: "new" as const, ...fields, options: [newHome] }, { kind: "new" as const, ...fields, ...extra, options: [newHome] }];
  expect(prepareDeliveryZones(zones({ departmentCodes: ["04"], districtCodes: ["040103"] }), context()))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field: "districtCodes", index: 1 } });
  expect(prepareDeliveryZones(zones({ departmentCodes: ["04"], provinceCodes: ["0401"], districtCodes: [] }), context()))
    .toMatchObject({ success: false, error: { field: "provinceCodes", index: 1 } });
  expect(prepareDeliveryZones(zones({ departmentCodes: ["99"], districtCodes: [] }), context()))
    .toMatchObject({ success: false, error: { field: "departmentCodes", index: 1 } });
  expect(prepareDeliveryZones(zones({ districtCodes: [] }), context()))
    .toMatchObject({ success: false, error: { field: "districtCodes", index: 1 } });
});

test("prepares a zone option marked paid at destination and keeps the delivery payment", () => {
  const result = prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, name: "Shalom", deliveryPayment: "at_destination", extraFee: null }, { ...newHome, name: "Moto" }] }], context());
  expect(result).toMatchObject({ success: true, data: [{ options: [{ name: "Shalom", deliveryPayment: "at_destination", extraFee: null }, { name: "Moto", deliveryPayment: "prepaid", extraFee: null }] }] });
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, deliveryPayment: undefined } as never] }], context()))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", optionIndex: 0 } });
});

test("parses an option's extra fee and trims its name", () => {
  const extraFee = { name: " Embalaje ", amount: price(5), payment: "at_destination" as const };
  expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), extraFee }]), "PEN", peruPlaces))
    .toMatchObject({ success: true, data: { options: [{ extraFee: { name: "Embalaje", amount: price(5), payment: "at_destination" } }] } });
});

test("rejects a fee name longer than 40 characters or an amount of zero", () => {
  const fee = { name: "Embalaje", amount: price(5), payment: "prepaid" as const };
  for (const extraFee of [{ ...fee, name: "n".repeat(41) }, { ...fee, name: " " }, { ...fee, amount: price(0) }, { ...fee, amount: price(-1) },
    { ...fee, amount: price(5.001) }, { ...fee, amount: { amount: 5, currency: "USD" } }, { ...fee, payment: "later" }, { name: "Embalaje" }, undefined]) {
    expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), extraFee }]), "PEN", peruPlaces))
      .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "extraFee", optionIndex: 0 } });
  }
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, extraFee: { name: "n".repeat(41), amount: price(5), payment: "prepaid" } }] }], context()))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "extraFee" } });
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, extraFee: { name: "Embalaje", amount: price(5), payment: "prepaid" } }] }], context()))
    .toMatchObject({ success: true, data: [{ options: [{ extraFee: { name: "Embalaje" } }] }] });
});

test("refuses a partial stored fee row", () => {
  for (const extraFee of [{ name: "Embalaje", amount: null, payment: null }, { name: null, amount: price(5), payment: "prepaid" }, { name: "Embalaje", amount: price(5), payment: null }]) {
    expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), extraFee }]), "PEN", peruPlaces)).toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "extraFee" } });
  }
});

test("saves an at-destination option without a price", () => {
  const result = prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, name: "Shalom", price: null, deliveryPayment: "at_destination" }] }], context());
  expect(result).toMatchObject({ success: true, data: [{ options: [{ name: "Shalom", price: null, deliveryPayment: "at_destination" }] }] });
});

test("rejects a prepaid option without a price with field price", () => {
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, price: null, deliveryPayment: "prepaid" }] }], context()))
    .toMatchObject({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field: "price", optionIndex: 0 } });
  expect(prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, price: undefined as never, deliveryPayment: "at_destination" }] }], context()))
    .toMatchObject({ success: false, error: { field: "price" } });
});

test("keeps S/ 0.00 as a price for prepaid and at-destination options", () => {
  const result = prepareDeliveryZones([{ kind: "new", ...fields, options: [{ ...newHome, price: price(0) }, { ...newHome, name: "Shalom", price: price(0), deliveryPayment: "at_destination" }] }], context());
  expect(result).toMatchObject({ success: true, data: [{ options: [{ price: price(0) }, { price: price(0), deliveryPayment: "at_destination" }] }] });
});

test("a stored prepaid option without a price does not parse", () => {
  expect(parseDeliveryZone(zoneValue(1, [{ ...homeOption(2), price: null }]), "PEN", peruPlaces)).toMatchObject({ success: false, error: { field: "price" } });
});
