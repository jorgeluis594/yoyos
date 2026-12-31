import { peruPlaces } from "@shared/countries/peru/places";
import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createDeliverySettingsApi } from "@mobile/features/delivery-settings/infrastructure/delivery-settings-api";
import type { DeliveryOptionsResponse } from "@shared/contracts/delivery-settings";
import { app } from "@core/src/app";
import { deleteCouriers, insertAgency, insertCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("No test port");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const companyId = randomUUID();
const courierName = "Courier de la app";
const courierId: string = await insertCourier(courierName);
await insertAgency({ courierId, name: "Agencia de la app" });
let userId: string | undefined;

const post = (path: string, body: unknown) =>
  fetch(`${base}${path}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

async function signedInSeller() {
  const credentials = { email: `mobile-options-${randomUUID()}@example.test`, password: "test-password-123" };
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Mobile options", country: "PE" } }); });
  const signup = await post("/api/auth/sign-up/email", { name: "Admin", ...credentials });
  expect(signup.status).toBe(200);
  userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const cookie = (await post("/api/auth/sign-in/email", credentials)).headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Missing test session");
  return cookie;
}

/** The app's adapter over a real HTTP transport. */
const adapterFor = (cookie: string) => createDeliverySettingsApi(async (path, init) => {
  const response = await fetch(`${base}${path}`, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), origin, cookie } });
  const body: unknown = await response.json();
  return response.ok ? ok(body) : err({ code: "API_ERROR", message: "Request failed", http: { status: response.status, body } });
});

afterAll(async () => {
  if (userId) await systemPrisma.user.delete({ where: { id: userId } });
  await withTenantIsolation(companyId, async () => {
    await prisma.deliveryOption.deleteMany();
    await prisma.deliveryZoneDistrict.deleteMany();
    await prisma.deliveryZone.deleteMany();
    await prisma.companyDeliverySettings.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
  await deleteCouriers([courierId]);
  await new Promise<void>(resolve => server.close(() => resolve()));
  await systemPrisma.$disconnect();
});

const zone = { enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] };
const option = { enabled: true, name: "Motorizado", price: { amount: 12, currency: "PEN" as const }, deliveryPayment: "prepaid" as const,
  extraFee: null, dispatch: null };

/** Every company shares the courier list and other files change it in parallel, so only this file's courier is compared. */
const withOwnCourier = (state: DeliveryOptionsResponse) => ({ ...state, couriers: state.couriers.filter(courier => courier.id === courierId) });

test("the app saves one zone and one option and reads a stale save as a conflict", async () => {
  const mobile = adapterFor(await signedInSeller());

  const zoned = await mobile.saveZone(peruPlaces, null, { expectedVersion: 0, name: "Lima", ...zone });
  expect(zoned).toMatchObject({ success: true, data: { version: 1, zones: [{ name: "Lima", options: [] }] } });
  if (!zoned.success) return;
  const zoneId = zoned.data.zones[0].id;

  const created = await mobile.createOption(peruPlaces, zoneId, { expectedVersion: 1, method: "home", ...option });
  expect(created).toMatchObject({ success: true, data: { version: 2 } });
  if (!created.success) return;
  const optionId = created.data.zones[0].options[0].id;

  const priced = await mobile.saveOption(peruPlaces, optionId, { expectedVersion: 2, ...option, price: { amount: 14, currency: "PEN" } });
  expect(priced).toMatchObject({ success: true, data: { version: 3, zones: [{ options: [{ id: optionId, price: { amount: 14 } }] }] } });
  const renamed = await mobile.saveZone(peruPlaces, zoneId, { expectedVersion: 3, ...zone, name: "Lima sur" });
  expect(renamed).toMatchObject({ success: true, data: { version: 4, zones: [{ id: zoneId, name: "Lima sur" }] } });

  expect(await mobile.saveOption(peruPlaces, optionId, { expectedVersion: 2, ...option })).toMatchObject({
    success: false, error: { code: "DELIVERY_SETTINGS_CONFLICT", currentVersion: 4, reason: "stale_version" },
  });
  if (!renamed.success) return;
  const expected = withOwnCourier(renamed.data);
  expect(expected.couriers).toEqual([{ id: courierId, name: courierName, selectable: true, departmentCodes: ["15"] }]);
  const read = await mobile.getOptions(peruPlaces);
  expect(read.success && withOwnCourier(read.data)).toEqual(expected);
});
