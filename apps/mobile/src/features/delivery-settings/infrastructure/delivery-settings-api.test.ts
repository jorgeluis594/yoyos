import { peruPlaces } from "@shared/countries/peru/places";
import { err, ok } from "@shared/functional";
import type { SaveDeliverySettingsRequest } from "@shared/contracts/delivery-settings";
import { createDeliverySettingsApi } from "@mobile/features/delivery-settings/infrastructure/delivery-settings-api";

const input = { expectedVersion: 0, agency: { enabled: false }, home: { enabled: false }, store: { enabled: true as const, pickupPoint: { name: " Store ", address: " Lima ", instructions: null } } };

test("validates absent settings and rejects corrupt or incomplete remote settings", async () => {
  const request = jest.fn(async () => ok({ version: 0, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false, pickupPoint: null } }));
  expect(await createDeliverySettingsApi(request).get()).toMatchObject({ success: true, data: { version: 0 } });
  expect(request).toHaveBeenCalledWith("/api/delivery-settings");
  for (const invalid of [{ version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: null } }, { version: -1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false, pickupPoint: null } }, {}]) {
    expect(await createDeliverySettingsApi(async () => ok(invalid)).get()).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  }
});

test("sends only normalized complete settings and requires the next saved version", async () => {
  const request = jest.fn<ReturnType<Parameters<typeof createDeliverySettingsApi>[0]>, Parameters<Parameters<typeof createDeliverySettingsApi>[0]>>(async () => ok({ version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Store", address: "Lima", instructions: null } } }));
  const api = createDeliverySettingsApi(request);
  expect(await api.save({ ...input, companyId: "forged" } as SaveDeliverySettingsRequest)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(request).not.toHaveBeenCalled();
  expect(await api.save(input)).toMatchObject({ success: true, data: { version: 1 } });
  expect(request).toHaveBeenCalledWith("/api/delivery-settings", { method: "PUT", headers: { "content-type": "application/json" },
    body: expect.any(String) });
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ expectedVersion: 0, agency: { enabled: false }, home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Store", address: "Lima", instructions: null } } });
  expect(await createDeliverySettingsApi(async () => ok({ version: 0, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false, pickupPoint: null } })).save(input))
    .toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("preserves save conflicts without retry and checks error status and operation", async () => {
  const request = jest.fn(async () => err({ code: "API_ERROR" as const, message: "Failed", http: { status: 409, body: { code: "DELIVERY_SETTINGS_CONFLICT", error: "Changed" } } }));
  const api = createDeliverySettingsApi(request);
  expect(await api.save(input)).toMatchObject({ success: false, error: { code: "DELIVERY_SETTINGS_CONFLICT" } });
  expect(request).toHaveBeenCalledTimes(1);
  expect(await api.get()).toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(await createDeliverySettingsApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status: 400, body: { code: "DELIVERY_SETTINGS_CONFLICT", error: "Changed" } } })).save(input))
    .toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
  expect(await createDeliverySettingsApi(async () => err({ code: "NETWORK_ERROR", message: "Offline" })).get()).toMatchObject({ success: false, error: { code: "NETWORK_ERROR" } });
});

const zoneId = "00000000-0000-4000-8000-000000000010";
const optionId = "00000000-0000-4000-8000-000000000011";
const price = { amount: 14, currency: "PEN" as const };
const homeOption = { id: optionId, method: "home" as const, name: "Standard", enabled: true, price, deliveryPayment: "prepaid" as const, extraFee: null, dispatch: null };
const zone = { id: zoneId, name: "Lima", enabled: true, departmentCodes: [] as string[], provinceCodes: [] as string[], districtCodes: ["150122"], options: [homeOption] };
const state = { version: 1, currency: "PEN", home: { enabled: true }, agency: { enabled: false }, couriers: [], zones: [zone] };
const zoneInput = { expectedVersion: 0, name: "Lima", enabled: true, departmentCodes: [] as string[], provinceCodes: [] as string[], districtCodes: ["150122"] };
const optionSave = { expectedVersion: 0, name: "Standard", enabled: true, price, deliveryPayment: "prepaid" as const, extraFee: null, dispatch: null };
type Args = Parameters<Parameters<typeof createDeliverySettingsApi>[0]>;
const refuses = (status: number, body: object) => createDeliverySettingsApi(async () => err({ code: "API_ERROR", message: "Failed", http: { status, body } }));

test("saving one zone or one option sends only it to its own route and requires the next version", async () => {
  const request = jest.fn<ReturnType<Parameters<typeof createDeliverySettingsApi>[0]>, Args>(async () => ok(state));
  const api = createDeliverySettingsApi(request);
  expect(await api.getOptions(peruPlaces)).toEqual(ok(state));
  expect(await api.saveZone(peruPlaces, null, zoneInput)).toEqual(ok(state));
  await api.saveZone(peruPlaces, zoneId, zoneInput);
  await api.createOption(peruPlaces, zoneId, { ...optionSave, method: "home" });
  await api.saveOption(peruPlaces, optionId, optionSave);
  expect(request.mock.calls.slice(1).map(([path, init]) => [path, init?.method, JSON.parse(String(init?.body))])).toEqual([
    ["/api/delivery-settings/zones", "POST", zoneInput],
    [`/api/delivery-settings/zones/${zoneId}`, "PUT", zoneInput],
    [`/api/delivery-settings/zones/${zoneId}/options`, "POST", { ...optionSave, method: "home" }],
    [`/api/delivery-settings/options/${optionId}`, "PUT", optionSave],
  ]);
  expect(await api.saveOption(peruPlaces, optionId, { ...optionSave, companyId: "forged" } as typeof optionSave)).toMatchObject({ error: { code: "INVALID_INPUT" } });
  expect(request).toHaveBeenCalledTimes(5);
  expect(await createDeliverySettingsApi(async () => ok({ ...state, version: 2 })).saveOption(peruPlaces, optionId, optionSave)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
});

test("an options answer that cannot be true is not used", async () => {
  expect(await createDeliverySettingsApi(async () => ok({ ...state, addedLater: [] })).getOptions(peruPlaces)).toEqual(ok(state));
  for (const invalid of [{ ...zone, districtCodes: ["000000"] }, { ...zone, districtCodes: ["150122", "150122"] },
    { ...zone, options: [homeOption, homeOption] }, { ...zone, options: [{ ...homeOption, price: { amount: -1, currency: "PEN" } }] },
    { ...zone, options: [{ ...homeOption, price: { amount: 1, currency: "USD" } }] }])
    expect(await createDeliverySettingsApi(async () => ok({ ...state, zones: [invalid] })).getOptions(peruPlaces)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
});

test("refusals keep their field and reason, and are believed only with their status", async () => {
  const conflict = { code: "DELIVERY_SETTINGS_CONFLICT", error: "Changed", currentVersion: 2, reason: "stale_version" };
  expect(await refuses(409, conflict).saveOption(peruPlaces, optionId, optionSave)).toMatchObject({ error: { code: conflict.code, currentVersion: 2 } });
  expect(await refuses(422, conflict).saveOption(peruPlaces, optionId, optionSave)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  expect(await refuses(422, { code: "INVALID_DELIVERY_OPTION", error: "Invalid", field: "name", reason: "name_taken" }).saveOption(peruPlaces, optionId, optionSave))
    .toMatchObject({ error: { code: "INVALID_DELIVERY_OPTION", field: "name", reason: "name_taken" } });
  expect(await refuses(404, { code: "OPTION_NOT_FOUND", error: "Missing" }).saveOption(peruPlaces, optionId, optionSave)).toMatchObject({ error: { code: "OPTION_NOT_FOUND" } });
  // A read cannot be answered with the refusal of a save.
  expect(await refuses(409, conflict).getOptions(peruPlaces)).toMatchObject({ error: { code: "INVALID_RESPONSE" } });
  const offline = jest.fn(async () => err({ code: "NETWORK_ERROR" as const, message: "Offline" }));
  expect(await createDeliverySettingsApi(offline).saveZone(peruPlaces, null, zoneInput)).toMatchObject({ error: { code: "NETWORK_ERROR" } });
  expect(offline).toHaveBeenCalledTimes(1);
});
