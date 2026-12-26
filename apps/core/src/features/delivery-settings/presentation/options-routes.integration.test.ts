import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { deliveryOptionsSchema, deliveryZonesSchema, type DeliveryOptionsResponse } from "@shared/contracts/delivery-settings";
import { app } from "@core/src/app";
import { deleteCouriers, insertAgency, insertCourier, withCatalogAdmin } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("No test port");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const fixtures: { cleanup: () => Promise<void> }[] = [];
const temporaryCouriers: string[] = [];
// The seeded couriers have no agencies on a clean database, so the file offers its own.
const courierName = "Courier de la prueba";
const courierId: string = await insertCourier(courierName);
temporaryCouriers.push(courierId);
await insertAgency({ courierId, name: "Agencia de la prueba" });
const path = "/api/delivery-settings";

/** Throwaway catalog entries keep tests from mutating the seeded couriers other files rely on. */
async function temporaryCourier(name: string) {
  const id = randomUUID();
  await withCatalogAdmin(query => query('INSERT INTO "Courier" (id, code, name, enabled) VALUES ($1, $2, $3, true)', [id, `t3_${id.replaceAll("-", "")}`, name]));
  temporaryCouriers.push(id);
  return id;
}

async function request(route: string, cookie: string, body?: unknown, method?: string) {
  return fetch(`${base}${route}`, { method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { origin, cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function fixture() {
  const companyId = randomUUID();
  const email = `options-${randomUUID()}@example.test`;
  const password = "test-password-123";
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Delivery options", country: "PE" } }); });
  const signup = await request("/api/auth/sign-up/email", "", { name: "Admin", email, password });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await request("/api/auth/sign-in/email", "", { email, password });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Missing test session");
  fixtures.push({ async cleanup() {
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => {
      await prisma.deliveryOptionAgency.deleteMany();
      await prisma.deliveryOption.deleteMany();
      await prisma.deliveryZoneDepartment.deleteMany();
      await prisma.deliveryZoneProvince.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany();
      await prisma.deliveryZone.deleteMany();
      await prisma.companyCourier.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } });
  return { companyId, cookie };
}

afterAll(async () => {
  for (const f of fixtures.reverse()) await f.cleanup();
  await deleteCouriers(temporaryCouriers);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await systemPrisma.$disconnect();
});

const zoneInput = (expectedVersion: number, name = "Lima") => ({ expectedVersion, name, enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] });
const optionInput = (expectedVersion: number) => ({ expectedVersion, enabled: true, price: { amount: 12, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, dispatch: null });

async function saved(response: Response, status: number): Promise<DeliveryOptionsResponse> {
  expect(response.status).toBe(status);
  return deliveryOptionsSchema.parse(await response.json());
}

/** Every company shares the courier list and other files change it in parallel, so only this file's courier is compared. */
const withOwnCourier = (state: DeliveryOptionsResponse) => ({ ...state, couriers: state.couriers.filter(courier => courier.id === courierId) });

/** A store with one zone holding a home option and an agency option, at version 3. */
async function storeWithOptions() {
  const store = await fixture();
  const first = await saved(await request(`${path}/zones`, store.cookie, zoneInput(0)), 201);
  const zoneId = first.zones[0].id;
  await saved(await request(`${path}/zones/${zoneId}/options`, store.cookie, { ...optionInput(1), method: "home", name: "Motorizado" }), 201);
  const state = await saved(await request(`${path}/zones/${zoneId}/options`, store.cookie, { ...optionInput(2), method: "agency", courierId }), 201);
  const agencyOption = state.zones[0].options.find(option => option.method === "agency");
  if (!agencyOption) throw new Error("Missing agency option");
  return { ...store, zoneId, state, agencyOption };
}

// Async callbacks: a Prisma query only runs when awaited, so it must be awaited inside the company context.
const storedOptions = (companyId: string) => withTenantIsolation(companyId, async () => await prisma.deliveryOption.findMany({ orderBy: { id: "asc" } }));
const storedVersion = (companyId: string) => withTenantIsolation(companyId,
  async () => (await prisma.companyDeliverySettings.findUnique({ where: { companyId } }))?.version);
const storedCouriers = (companyId: string) => withTenantIsolation(companyId, async () => await prisma.companyCourier.findMany());

test("saving one option changes no other option or zone", async () => {
  const store = await storeWithOptions();
  expect(store.agencyOption).toMatchObject({ name: courierName, courierId });
  await saved(await request(`${path}/zones`, store.cookie, zoneInput(3, "Provincias")), 201);
  const before = await storedOptions(store.companyId);
  const couriersBefore = await storedCouriers(store.companyId);
  expect(couriersBefore).toMatchObject([{ courierId, enabled: true }]);

  const state = await saved(await request(`${path}/options/${store.agencyOption.id}`, store.cookie, { ...optionInput(4), price: { amount: 14, currency: "PEN" },
    dispatch: { weekdays: [4, 2, 2], transitDays: 2 } }, "PUT"), 200);
  expect(state.version).toBe(5);
  const after = await storedOptions(store.companyId);
  expect(after.filter(option => option.id !== store.agencyOption.id)).toEqual(before.filter(option => option.id !== store.agencyOption.id));
  // Weekdays are written sorted and unique, so the configuration stays readable.
  expect(after.find(option => option.id === store.agencyOption.id)).toMatchObject({ name: courierName, dispatchWeekdays: [2, 4], transitDays: 2, courierId });
  expect(await storedCouriers(store.companyId)).toEqual(couriersBefore);

  const renamed = await saved(await request(`${path}/zones/${store.zoneId}`, store.cookie, { ...zoneInput(5, "Lima sur"), districtCodes: ["150130"] }, "PUT"), 200);
  expect(renamed.zones.find(zone => zone.id === store.zoneId)).toMatchObject({ name: "Lima sur", districtCodes: ["150130"] });
  expect(await storedOptions(store.companyId)).toEqual(after);
  expect(withOwnCourier(await saved(await request(`${path}/options`, store.cookie), 200))).toEqual(withOwnCourier(renamed));
});

test("repeating a save after a lost answer conflicts and creates nothing", async () => {
  const store = await fixture();
  const zone = await saved(await request(`${path}/zones`, store.cookie, zoneInput(0)), 201);
  const zoneId = zone.zones[0].id;
  const create = { ...optionInput(1), method: "agency", courierId };
  await saved(await request(`${path}/zones/${zoneId}/options`, store.cookie, create), 201);
  for (const repeat of [await request(`${path}/zones/${zoneId}/options`, store.cookie, create), await request(`${path}/zones`, store.cookie, zoneInput(0))]) {
    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toMatchObject({ code: "DELIVERY_SETTINGS_CONFLICT", currentVersion: 2, reason: "stale_version" });
  }
  expect(await storedOptions(store.companyId)).toHaveLength(1);
});

test("a refused save writes nothing: a courier without agencies and a taken name", async () => {
  const store = await storeWithOptions();
  const idle = await temporaryCourier("Courier sin agencias");
  const state = await saved(await request(`${path}/options`, store.cookie), 200);
  expect(state.couriers.find(courier => courier.id === idle)).toMatchObject({ selectable: false, departmentCodes: [] });
  expect(state.couriers.find(courier => courier.id === courierId)).toMatchObject({ selectable: true });
  const before = await storedOptions(store.companyId);
  const route = `${path}/zones/${store.zoneId}/options`;
  const unavailable = await request(route, store.cookie, { ...optionInput(3), method: "agency", courierId: idle });
  expect(unavailable.status).toBe(422);
  expect(await unavailable.json()).toMatchObject({ code: "INVALID_DELIVERY_OPTION", field: "courierId", reason: "courier_unavailable" });
  const taken = await request(route, store.cookie, { ...optionInput(3), method: "home", name: courierName.toUpperCase() });
  expect(await taken.json()).toMatchObject({ field: "name", reason: "name_taken" });
  expect(await storedOptions(store.companyId)).toEqual(before);
  expect(await storedVersion(store.companyId)).toBe(3);
  expect((await storedCouriers(store.companyId)).map(courier => courier.courierId)).toEqual([courierId]);
});

test("another company's zone and option are not found", async () => {
  const owner = await storeWithOptions();
  const outsider = await fixture();
  await saved(await request(`${path}/zones`, outsider.cookie, zoneInput(0)), 201);
  const attempts = [
    { response: await request(`${path}/zones/${owner.zoneId}`, outsider.cookie, zoneInput(1), "PUT"), code: "ZONE_NOT_FOUND" },
    { response: await request(`${path}/zones/${owner.zoneId}/options`, outsider.cookie, { ...optionInput(1), method: "home", name: "Taxi" }), code: "ZONE_NOT_FOUND" },
    { response: await request(`${path}/options/${owner.agencyOption.id}`, outsider.cookie, optionInput(1), "PUT"), code: "OPTION_NOT_FOUND" },
    { response: await request(`${path}/options/not-an-id`, outsider.cookie, optionInput(1), "PUT"), code: "OPTION_NOT_FOUND" },
  ];
  for (const { response, code } of attempts) {
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code });
  }
  expect((await saved(await request(`${path}/options`, outsider.cookie), 200)).zones).toMatchObject([{ options: [] }]);
  expect(withOwnCourier(await saved(await request(`${path}/options`, owner.cookie), 200))).toEqual(withOwnCourier(owner.state));
});

test("an installed app saves twenty agency options with every agency ticked", async () => {
  const store = await fixture();
  const bigCourierId = await temporaryCourier("Courier grande");
  // More than any courier of the catalog has today.
  const agencyIds: string[] = [];
  for (let index = 0; index < 500; index += 1) agencyIds.push(await insertAgency({ courierId: bigCourierId, name: `Agencia ${index}` }));
  const option = { kind: "new", method: "agency", enabled: true, price: { amount: 12, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, agencyIds };
  const body = { expectedVersion: 0, zones: [{ kind: "new", name: "Provincias", enabled: true, districtCodes: ["150122"],
    options: Array.from({ length: 20 }, (_, index) => ({ ...option, name: `Envío ${index}` })) }] };
  expect(JSON.stringify(body).length).toBeGreaterThan(100_000);
  const response = await request(`${path}/zones`, store.cookie, body, "PUT");
  expect(response.status).toBe(200);
  expect(deliveryZonesSchema.parse(await response.json()).zones[0].options).toHaveLength(20);
  // The larger limit is only for that route.
  expect((await request(`${path}/zones`, store.cookie, body, "POST")).status).toBe(413);
}, 180_000);
