import { peruPlaces } from "@shared/countries/peru/places";
import { expect, test } from "vitest";
import { prepareOption, prepareZone, type CourierChoice, type OptionEdit, type ZoneEdit } from "@core/src/features/delivery-settings/domain/delivery-option-edit";
import type { DeliveryZone } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { CourierCatalogId } from "@core/src/features/delivery-settings/domain/delivery-settings";

const zoneId = "00000000-0000-4000-8000-000000000001";
const homeId = "00000000-0000-4000-8000-000000000002";
const agencyId = "00000000-0000-4000-8000-000000000003";
const shalomId = "00000000-0000-4000-8000-000000000010" as CourierCatalogId;
const olvaId = "00000000-0000-4000-8000-000000000011" as CourierCatalogId;
const newId = "00000000-0000-4000-8000-000000000099";
const price = { amount: 12, currency: "PEN" as const };

const shalom: CourierChoice = { id: shalomId, name: "Shalom", selectable: true, departmentCodes: ["15"] };
const olva: CourierChoice = { id: olvaId, name: "Olva", selectable: false, departmentCodes: [] };

const option = { zoneId, enabled: true, price, deliveryPayment: "prepaid", extraFee: null, dispatch: null };
const zones = [{ id: zoneId, name: "Provincias", enabled: true, departmentCodes: ["15"], provinceCodes: [], districtCodes: [], options: [
  { ...option, id: homeId, method: "home", name: "Motorizado" },
  { ...option, id: agencyId, method: "agency", name: "Shalom centro", courierId: olvaId, agencyIds: [] },
] }] as unknown as readonly DeliveryZone[];

const edit: OptionEdit = { option: { kind: "new", zoneId, method: "agency" }, courierId: shalomId, enabled: true, price,
  deliveryPayment: "prepaid", extraFee: null, dispatch: null };
const existingAgency = { kind: "existing", id: agencyId } as const;
const prepare = (input: Partial<OptionEdit>, courier: CourierChoice | null = shalom) =>
  prepareOption({ ...edit, ...input }, { zones, currency: "PEN", courier, generateId: () => newId });
const refused = (field: string, reason: string) => ({ success: false, error: { code: "INVALID_DELIVERY_OPTION", field, reason } });

test("a new agency option takes its courier's name and an edited one keeps its own", () => {
  expect(prepare({ name: "Ignored" })).toMatchObject({ success: true, data: { id: newId, name: "Shalom", courierId: shalomId } });
  // Its courier has no agencies now: unchanged, it is not validated again.
  expect(prepare({ option: existingAgency, courierId: olvaId, name: "Ignored" }, olva)).toMatchObject({ success: true, data: { name: "Shalom centro", courierId: olvaId } });
  expect(prepare({ option: existingAgency, courierId: undefined }, null)).toMatchObject({ success: true, data: { name: "Shalom centro" } });
  expect(prepare({ option: existingAgency })).toMatchObject({ success: true, data: { name: "Shalom", courierId: shalomId } });
});

test("a courier without agencies, or unknown, cannot be chosen", () => {
  expect(prepare({ courierId: olvaId }, olva)).toMatchObject(refused("courierId", "courier_unavailable"));
  expect(prepare({ courierId: newId }, null)).toMatchObject(refused("courierId", "courier_unavailable"));
  expect(prepare({ courierId: undefined }, null)).toMatchObject(refused("courierId", "required"));
});

test("an option without courier cannot be turned on", () => {
  const stored = [{ ...zones[0], options: [{ ...zones[0].options[1], courierId: null, enabled: false }] }] as readonly DeliveryZone[];
  const save = (enabled: boolean) => prepareOption({ ...edit, option: existingAgency, courierId: undefined, enabled },
    { zones: stored, currency: "PEN", courier: null, generateId: () => newId });
  expect(save(true)).toMatchObject(refused("courierId", "required"));
  expect(save(false)).toMatchObject({ success: true, data: { courierId: null, enabled: false } });
});

test("an option name taken by a home option of the zone is refused ignoring case", () => {
  expect(prepare({ option: { kind: "new", zoneId, method: "home" }, name: " MOTORIZADO " })).toMatchObject(refused("name", "name_taken"));
  expect(prepare({}, { ...shalom, name: "motorizado" })).toMatchObject(refused("name", "name_taken"));
  // An option does not clash with its own name.
  expect(prepare({ option: { kind: "existing", id: homeId }, name: "motorizado" })).toMatchObject({ success: true, data: { name: "motorizado", courierId: null } });
});

test("a home option needs a name, a price unless paid at destination, and a complete fee", () => {
  const home = { kind: "new", zoneId, method: "home" } as const;
  expect(prepare({ option: home, name: "  " })).toMatchObject(refused("name", "required"));
  expect(prepare({ option: home, name: "a".repeat(121) })).toMatchObject(refused("name", "invalid"));
  expect(prepare({ option: home, name: "Taxi", price: null })).toMatchObject(refused("price", "required"));
  expect(prepare({ option: home, name: "Taxi", price: { amount: -1, currency: "PEN" } })).toMatchObject(refused("price", "invalid"));
  expect(prepare({ option: home, name: "Taxi", price: null, deliveryPayment: "at_destination" })).toMatchObject({ success: true, data: { price: null } });
  expect(prepare({ option: home, name: "Taxi", extraFee: { name: "Caja", amount: { amount: 0, currency: "PEN" }, payment: "prepaid" } }))
    .toMatchObject(refused("extraFee", "invalid"));
});

test("weekdays are stored sorted and unique", () => {
  expect(prepare({ dispatch: { weekdays: [4, 2, 4, 2], transitDays: 2 } })).toMatchObject({ success: true, data: { dispatch: { weekdays: [2, 4], transitDays: 2 } } });
  expect(prepare({ dispatch: { weekdays: [], transitDays: 2 } })).toMatchObject(refused("dispatch", "invalid"));
  expect(prepare({ dispatch: { weekdays: [1], transitDays: 9 } })).toMatchObject(refused("dispatch", "invalid"));
});

test("an unknown zone or option is not found", () => {
  expect(prepare({ option: { kind: "new", zoneId: newId, method: "home" }, name: "Taxi" })).toMatchObject({ success: false, error: { code: "ZONE_NOT_FOUND" } });
  expect(prepare({ option: { kind: "existing", id: newId } })).toMatchObject({ success: false, error: { code: "OPTION_NOT_FOUND" } });
});

test("a zone needs a name and at least one valid place", () => {
  const zone: ZoneEdit = { zone: { kind: "new" }, name: " Lima ", enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] };
  const save = (input: Partial<ZoneEdit>) => prepareZone({ ...zone, ...input }, zones, () => newId, peruPlaces);
  const zoneRefused = (field: string, reason: string) => ({ success: false, error: { code: "INVALID_DELIVERY_ZONE", field, reason } });
  expect(save({})).toMatchObject({ success: true, data: { id: newId, name: "Lima" } });
  expect(save({ zone: { kind: "existing", id: zoneId } })).toMatchObject({ success: true, data: { id: zoneId } });
  expect(save({ zone: { kind: "existing", id: newId } })).toMatchObject({ success: false, error: { code: "ZONE_NOT_FOUND" } });
  expect(save({ name: "" })).toMatchObject(zoneRefused("name", "required"));
  expect(save({ districtCodes: [] })).toMatchObject(zoneRefused("districtCodes", "required"));
  expect(save({ districtCodes: ["999999"] })).toMatchObject(zoneRefused("districtCodes", "invalid"));
});
