import { expect, test } from "vitest";
import { latestSettings, pickupStore, settingsRequest, type Confirmed } from "@core/app/components/use-instant-delivery-settings";
import type { DeliverySettingsResponse, DeliveryOptionsResponse } from "@shared/contracts/delivery-settings";

const point = { name: "Tienda Cercado", address: "Calle Mercaderes 210", instructions: null };
const confirmed = (store: Confirmed["store"] = { enabled: false, pickupPoint: null }): Confirmed =>
  ({ version: 4, home: { enabled: true }, agency: { enabled: false }, store });

test("settingsRequest changes only the toggled method over the confirmed settings", () => {
  const base = confirmed({ enabled: true, pickupPoint: point });
  expect(settingsRequest(base, { method: "agency", enabled: true })).toEqual({ expectedVersion: 4, home: { enabled: true }, agency: { enabled: true }, store: { enabled: true, pickupPoint: point } });
  expect(settingsRequest(base, { method: "home", enabled: false })).toEqual({ expectedVersion: 4, home: { enabled: false }, agency: { enabled: false }, store: { enabled: true, pickupPoint: point } });
  expect(settingsRequest(base, { method: "store", store: { enabled: false, pickupPoint: point } }).store).toEqual({ enabled: false, pickupPoint: point });
});

test("the pickup fields save a trimmed point with the given switch, and name the required ones left empty", () => {
  expect(pickupStore({ name: " Tienda Cercado ", address: "Calle Mercaderes 210", instructions: " " }, true)).toEqual({ store: { enabled: true, pickupPoint: point } });
  expect(pickupStore({ name: "Tienda Cercado", address: "Calle Mercaderes 210", instructions: "" }, false)).toEqual({ store: { enabled: false, pickupPoint: point } });
  expect(pickupStore({ name: " ", address: "", instructions: "Timbre" }, true)).toEqual({ missing: ["name", "address"] });
});

test("an older loader revalidation never overwrites a newer save", () => {
  const loaded = { ...confirmed(), couriers: [] } satisfies DeliverySettingsResponse;
  const newer = { ...loaded, version: 6, agency: { enabled: true } };
  expect(latestSettings(loaded, newer, undefined)).toBe(newer);
  expect(latestSettings(newer, loaded, undefined)).toBe(newer);
  const options = { version: 7, home: { enabled: false }, agency: { enabled: true } } as DeliveryOptionsResponse;
  expect(latestSettings(loaded, newer, options)).toMatchObject({ version: 7, home: { enabled: false }, agency: { enabled: true }, store: loaded.store });
});

