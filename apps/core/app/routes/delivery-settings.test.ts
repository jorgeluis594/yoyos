import { afterEach, expect, test, vi } from "vitest";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { action, loader } from "@core/app/routes/delivery-settings";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { deliveryOptions } from "@core/src/features/delivery-settings/delivery-options-composition";
import { dispatchSender } from "@core/src/features/dispatch-sender/composition";
import { log } from "@core/src/shared/infrastructure/logger";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const access = { company: { id: "00000000-0000-4000-8000-000000000001", country: "PE" }, user: { id: "00000000-0000-4000-8000-000000000002" }, permissions: permissionsOf("admin") };
const context = { get: () => access } as unknown as ActionFunctionArgs["context"];
const input = { expectedVersion: 0, agency: { enabled: false }, home: { enabled: false }, store: { enabled: true, pickupPoint: { name: " Store ", address: " Lima ", instructions: null } } };
function save(body: unknown) {
  return action({ context, request: new Request("http://localhost/es-PE/settings/delivery", { method: "POST", body: JSON.stringify(body) }) } as ActionFunctionArgs);
}
afterEach(() => vi.restoreAllMocks());

test("validates the full settings body and takes company and author from the session", async () => {
  const write = vi.spyOn(deliverySettings, "save").mockResolvedValue({ success: true, data: { version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Store", address: "Lima", instructions: null } } } });
  expect(await save({ ...input, companyId: "forged" })).toEqual({ error: "invalid" });
  expect(await save({ ...input, agency: { enabled: false }, home: { enabled: false }, store: { enabled: true, pickupPoint: null } })).toEqual({ error: "invalid" });
  expect(write).not.toHaveBeenCalled();
  expect(await save(input)).toMatchObject({ saved: { version: 1 } });
  expect(write).toHaveBeenCalledWith({ expectedVersion: 0, agency: { enabled: false }, home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Store", address: "Lima", instructions: null } } }, { companyId: access.company.id, userId: access.user.id });
});

test("returns a recoverable conflict without silently retrying a stale version", async () => {
  const write = vi.spyOn(deliverySettings, "save").mockResolvedValue({ success: false, error: { code: "DELIVERY_SETTINGS_CONFLICT", message: "Changed", currentVersion: 1, reason: "stale_version" } });
  expect(await save(input)).toEqual({ error: "conflict" });
  expect(write).toHaveBeenCalledOnce();
});

test("reports unexpected failures safely", async () => {
  vi.spyOn(deliverySettings, "save").mockRejectedValue(new Error("Private detail"));
  const failure = vi.spyOn(log, "error").mockImplementation(() => {});
  expect(await save(input)).toEqual({ error: "saveError" });
  expect(failure).toHaveBeenCalledOnce();
  expect(failure.mock.calls[0][0]).toMatchObject({ event: "delivery_settings_request_failed", entryPoint: "web_action", operation: "save_delivery_settings", userId: access.user.id, errorCode: "INTERNAL_ERROR" });
});

test("the loader returns the sender state of the session company without touching the settings version", async () => {
  const state = { configured: { name: null, phone: "977" }, effective: { name: "Mi Negocio", phone: "977" } };
  const read = vi.spyOn(dispatchSender, "get").mockResolvedValue({ success: true, data: state });
  const settings = { version: 3, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false as const, pickupPoint: null } };
  vi.spyOn(deliverySettings, "get").mockResolvedValue({ success: true, data: settings });
  vi.spyOn(deliveryOptions, "read").mockResolvedValue({ success: true, data: { version: 3, currency: "PEN", home: { enabled: false }, agency: { enabled: false }, zones: [], couriers: [] } });
  const named = { get: () => ({ ...access, company: { ...access.company, name: "Mi Negocio" } }) } as unknown as LoaderFunctionArgs["context"];
  const loaded = await loader({ context: named, request: new Request("http://localhost/es-PE/settings/delivery") } as LoaderFunctionArgs);
  expect(loaded).toMatchObject({ version: 3, sender: state, companyName: "Mi Negocio", options: { version: 3, zones: [] } });
  expect(read).toHaveBeenCalledWith(access.company.id);
});

test("a company outside the catalog's country opens delivery settings without options", async () => {
  vi.spyOn(dispatchSender, "get").mockResolvedValue({ success: true, data: { configured: { name: null, phone: null }, effective: { name: "Store", phone: null } } });
  vi.spyOn(deliverySettings, "get").mockResolvedValue({ success: true, data: { version: 0, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false as const, pickupPoint: null } } });
  const read = vi.spyOn(deliveryOptions, "read");
  const abroad = { get: () => ({ ...access, company: { ...access.company, country: "US", name: "Store" } }) } as unknown as LoaderFunctionArgs["context"];
  expect(await loader({ context: abroad, request: new Request("http://localhost/x") } as LoaderFunctionArgs)).toMatchObject({ options: null });
  expect(read).not.toHaveBeenCalled();
});

test("the loader fails with 503 when the sender cannot be read instead of showing an empty card", async () => {
  vi.spyOn(dispatchSender, "get").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  vi.spyOn(deliverySettings, "get").mockResolvedValue({ success: true, data: { version: 3, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false as const, pickupPoint: null } } });
  await expect(loader({ context, request: new Request("http://localhost/x") } as LoaderFunctionArgs)).rejects.toMatchObject({ status: 503 });
});
