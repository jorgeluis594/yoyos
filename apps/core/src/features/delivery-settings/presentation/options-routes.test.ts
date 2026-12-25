import express from "express";
import { afterEach, expect, test, vi } from "vitest";
import { deliveryOptions } from "@core/src/features/delivery-settings/delivery-options-composition";
import type { DeliveryOptionsError, DeliveryOptionsState } from "@core/src/features/delivery-settings/application/delivery-options";
import { deliveryOptionsRoutes } from "@core/src/features/delivery-settings/presentation/options-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const context = { companyId: "00000000-0000-4000-8000-000000000001", userId: "admin" };
const zoneId = "00000000-0000-4000-8000-000000000002";
const optionId = "00000000-0000-4000-8000-000000000003";
const state = { version: 2, currency: "PEN", home: { enabled: true }, agency: { enabled: true }, couriers: [], zones: [{
  id: zoneId, name: "Lima", enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"], options: [{
    id: optionId, zoneId, method: "agency", name: "Shalom", enabled: true, price: { amount: 14, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null,
    dispatch: null, courierId: "00000000-0000-4000-8000-000000000004", agencyIds: [],
  }],
}] } as unknown as DeliveryOptionsState;
const zone = { expectedVersion: 1, name: "Lima", enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] };
const option = { expectedVersion: 1, enabled: true, price: { amount: 14, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, dispatch: null };
const servers: import("node:http").Server[] = [];

async function request(path: string, method = "GET", body?: unknown, role: "admin" | "seller" = "admin") {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.auth = { permissions: permissionsOf(role), company: { id: context.companyId }, user: { id: context.userId } };
    next();
  });
  app.use("/api/delivery-settings", deliveryOptionsRoutes);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/delivery-settings${path}`,
    { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

test("each route saves what its path names, for the signed-in company, and answers only the contract's fields", async () => {
  const ok = { success: true as const, data: state };
  const saveZone = vi.spyOn(deliveryOptions, "saveZone").mockResolvedValue(ok);
  const saveOption = vi.spyOn(deliveryOptions, "saveOption").mockResolvedValue(ok);
  vi.spyOn(deliveryOptions, "read").mockResolvedValue(ok);
  const read = await request("/options");
  expect(read.status).toBe(200);
  expect(read.body.zones[0].options[0]).not.toHaveProperty("zoneId");
  expect(read.body.zones[0].options[0]).not.toHaveProperty("agencyIds");

  expect((await request("/zones", "POST", zone)).status).toBe(201);
  expect(saveZone).toHaveBeenLastCalledWith({ ...zone, zone: { kind: "new" } }, context);
  expect((await request(`/zones/${zoneId}`, "PUT", zone)).status).toBe(200);
  expect(saveZone).toHaveBeenLastCalledWith({ ...zone, zone: { kind: "existing", id: zoneId } }, context);
  expect((await request(`/zones/${zoneId}/options`, "POST", { ...option, method: "home", name: "Taxi" })).status).toBe(201);
  expect(saveOption).toHaveBeenLastCalledWith({ ...option, name: "Taxi", option: { kind: "new", zoneId, method: "home" } }, context);
  expect((await request(`/options/${optionId}`, "PUT", option)).status).toBe(200);
  expect(saveOption).toHaveBeenLastCalledWith({ ...option, option: { kind: "existing", id: optionId } }, context);
});

test("a seller reads the options and cannot write them", async () => {
  vi.spyOn(deliveryOptions, "read").mockResolvedValue({ success: true, data: state });
  const saveZone = vi.spyOn(deliveryOptions, "saveZone");
  const saveOption = vi.spyOn(deliveryOptions, "saveOption");
  expect((await request("/options", "GET", undefined, "seller")).status).toBe(200);
  for (const [path, method] of [["/zones", "POST"], [`/zones/${zoneId}`, "PUT"], [`/zones/${zoneId}/options`, "POST"], [`/options/${optionId}`, "PUT"]])
    expect((await request(path, method, zone, "seller")).status).toBe(403);
  expect(saveZone).not.toHaveBeenCalled();
  expect(saveOption).not.toHaveBeenCalled();
});

test("a body outside the contract is refused before saving", async () => {
  const saveOption = vi.spyOn(deliveryOptions, "saveOption");
  for (const body of [{ ...option, agencyIds: [] }, { ...option, method: "home" }, { ...option, companyId: context.companyId }, { ...option, price: undefined }])
    expect((await request(`/options/${optionId}`, "PUT", body)).status).toBe(400);
  expect((await request(`/options/${optionId}`, "PUT")).status).toBe(415);
  expect(saveOption).not.toHaveBeenCalled();
});

test("each refusal of a save has its status and says which field", async () => {
  const cases: [DeliveryOptionsError, number, object][] = [
    [{ code: "ZONE_NOT_FOUND", message: "x" }, 404, { code: "ZONE_NOT_FOUND" }],
    [{ code: "OPTION_NOT_FOUND", message: "x" }, 404, { code: "OPTION_NOT_FOUND" }],
    [{ code: "DELIVERY_SETTINGS_CONFLICT", reason: "stale_version", currentVersion: 3, message: "x" }, 409, { code: "DELIVERY_SETTINGS_CONFLICT", currentVersion: 3, reason: "stale_version" }],
    [{ code: "INVALID_DELIVERY_OPTION", field: "courierId", reason: "courier_unavailable", message: "x" }, 422, { field: "courierId", reason: "courier_unavailable" }],
    [{ code: "INVALID_DELIVERY_ZONE", field: "name", reason: "required", message: "x" }, 422, { field: "name", reason: "required" }],
    [{ code: "UNSUPPORTED_COUNTRY", message: "x" }, 422, { code: "UNSUPPORTED_COUNTRY" }],
    [{ code: "PERSISTENCE_UNAVAILABLE", message: "x" }, 503, { code: "SERVICE_UNAVAILABLE" }],
    [{ code: "INTERNAL_ERROR", message: "x" }, 500, { code: "INTERNAL_ERROR" }],
  ];
  for (const [error, status, body] of cases) {
    vi.spyOn(deliveryOptions, "saveOption").mockResolvedValue({ success: false, error });
    expect(await request(`/options/${optionId}`, "PUT", option)).toMatchObject({ status, body });
  }
});
