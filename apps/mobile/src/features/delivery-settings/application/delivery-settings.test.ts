import { peruPlaces } from "@shared/countries/peru/places";
import { coverageWarnings, newOptionDraft, optionInput, pickupStore, saveIsInDoubt, settingsRequest, zoneInput, type Confirmed } from "@mobile/features/delivery-settings/application/delivery-settings";

const point = { name: "Tienda Cercado", address: "Calle Mercaderes 210", instructions: null };
const confirmed = (store: Confirmed["store"] = { enabled: false, pickupPoint: null }): Confirmed =>
  ({ version: 4, home: { enabled: true }, agency: { enabled: false }, store });
const filled = { name: point.name, address: point.address, instructions: "" };

test("settingsRequest changes only the toggled method over the confirmed settings", () => {
  const base = confirmed({ enabled: true, pickupPoint: point });
  expect(settingsRequest(base, { method: "agency", enabled: true })).toEqual({ expectedVersion: 4, home: { enabled: true }, agency: { enabled: true }, store: { enabled: true, pickupPoint: point } });
  expect(settingsRequest(base, { method: "home", enabled: false })).toEqual({ expectedVersion: 4, home: { enabled: false }, agency: { enabled: false }, store: { enabled: true, pickupPoint: point } });
  expect(settingsRequest(base, { method: "store", store: { enabled: false, pickupPoint: point } }).store).toEqual({ enabled: false, pickupPoint: point });
});

test("the pickup point is saved trimmed and only complete", () => {
  expect(pickupStore({ ...filled, name: " Tienda Cercado " }, true)).toEqual({ store: { enabled: true, pickupPoint: point } });
  expect(pickupStore({ name: "", address: " ", instructions: "Timbre" }, true)).toEqual({ missing: ["name", "address"] });
});

const shalom = { id: "00000000-0000-4000-8000-000000000101", name: "Shalom", selectable: true, departmentCodes: ["15"] };
const olva = { id: "00000000-0000-4000-8000-000000000102", name: "Olva", selectable: false, departmentCodes: [] };
const agency = { id: "00000000-0000-4000-8000-000000000011", method: "agency" as const, name: "Shalom centro", enabled: true, price: { amount: 12, currency: "PEN" as const },
  deliveryPayment: "prepaid" as const, extraFee: null, dispatch: null, courierId: shalom.id };
const zone = { id: "00000000-0000-4000-8000-000000000010", name: "Lima", enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"], options: [agency] };
const context = { zone, saved: null, couriers: [shalom, olva], currency: "PEN" as const };

test("a new option starts Monday to Friday with one day and the only courier there is", () => {
  expect(newOptionDraft([shalom, olva])).toMatchObject({ weekdays: [1, 2, 3, 4, 5], transitDays: 1, courierId: shalom.id, enabled: true });
  expect(optionInput({ ...newOptionDraft([shalom, olva]), method: "agency", amount: "12,50", weekdays: [4, 2] }, context)).toEqual({ input: {
    courierId: shalom.id, enabled: true, price: { amount: 12.5, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, dispatch: { weekdays: [2, 4], transitDays: 1 } } });
});

test("an option names what is missing before anything is sent", () => {
  const draft = newOptionDraft([shalom]);
  expect(optionInput({ ...draft, name: " shalom CENTRO ", amount: "" }, context)).toEqual({ errors: { name: "nameTaken", price: "priceRequired" } });
  expect(optionInput({ ...draft, method: "agency", courierId: null, amount: "-1", feeName: "Embalaje" }, context))
    .toEqual({ errors: { courierId: "courierRequired", price: "amountInvalid", extraFee: "feeIncomplete" } });
  expect(optionInput({ ...draft, method: "agency", courierId: olva.id, amount: "1" }, context)).toEqual({ errors: { courierId: "noAgencies" } });
  // Paid at destination allows an empty price, and no weekdays means no dispatch plan.
  expect(optionInput({ ...draft, name: "Taxi", paidAtDestination: true, weekdays: [] }, context)).toMatchObject({ input: { name: "Taxi", price: null, dispatch: null } });
});

test("a saved option without courier stays savable while it is off", () => {
  const saved = { ...agency, courierId: null, enabled: false };
  const draft = { ...newOptionDraft([]), method: "agency" as const, amount: "8", enabled: false };
  expect(optionInput(draft, { ...context, saved })).toMatchObject({ input: { enabled: false } });
  expect(optionInput({ ...draft, enabled: true }, { ...context, saved })).toEqual({ errors: { courierId: "courierRequired" } });
});

test("a zone needs a name and at least one place", () => {
  const places = { departmentCodes: [], provinceCodes: [], districtCodes: [] };
  expect(zoneInput({ name: " ", enabled: true, places })).toEqual({ errors: { name: "nameRequired", places: "placesRequired" } });
});

test("a method is warned about when it is on and covers no place", () => {
  const options = { zones: [zone], couriers: [shalom] };
  expect(coverageWarnings(options, { home: true, agency: true }, peruPlaces)).toEqual({ home: true, agency: false });
  expect(coverageWarnings({ zones: [zone], couriers: [olva] }, { home: false, agency: true }, peruPlaces)).toEqual({ home: false, agency: true });
});

test("only an answer that may have been saved is in doubt", () => {
  expect(saveIsInDoubt({ code: "NETWORK_ERROR", message: "" })).toBe(true);
  expect(saveIsInDoubt({ code: "DELIVERY_SETTINGS_CONFLICT", message: "" })).toBe(false);
  expect(saveIsInDoubt({ code: "PERMISSION_DENIED", message: "" })).toBe(false);
});
