import { afterAll, afterEach, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import { app } from "@core/src/app";
import { createEventBusRuntime } from "@core/src/composition/event-bus";
import { bootstrapEventHandlers, createMainPlaces } from "@core/src/composition/event-handlers";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

type Runtime = ReturnType<typeof createEventBusRuntime>;
const events = globalThis as typeof globalThis & { __yoyosEvents?: Runtime };
const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Integration server did not bind");
const api = `http://127.0.0.1:${address.port}`;
const emails: string[] = [];
const companies: string[] = [];

const post = (path: string, body: unknown, cookie?: string) => fetch(`${api}${path}`, {
  method: "POST", headers: { origin: baseUrl, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body), redirect: "manual" });

async function verifiedSession() {
  const email = `main-warehouse-${crypto.randomUUID()}@example.test`;
  emails.push(email);
  expect((await post("/api/auth/sign-up/email", { name: "Warehouse test", email, password: "test-password-123", callbackURL: `${baseUrl}/account-verified` })).status).toBe(200);
  await systemPrisma.user.update({ where: { email }, data: { emailVerified: true } });
  const signedIn = await post("/api/auth/sign-in/email", { email, password: "test-password-123" });
  return signedIn.headers.get("set-cookie")!.split(";")[0];
}

const mainWarehouses = (companyId: string) => withTenantIsolation(companyId, async () => await prisma.warehouse.findMany({ where: { companyId } }));

afterEach(() => { vi.restoreAllMocks(); delete events.__yoyosEvents; });
afterAll(async () => {
  for (const companyId of companies) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany({ where: { companyId } }); await prisma.warehouse.deleteMany({ where: { companyId } }); });
  await systemPrisma.user.deleteMany({ where: { email: { in: emails } } });
  for (const companyId of companies) await withTenantIsolation(companyId, async () => { await prisma.company.deleteMany({ where: { id: companyId } }); });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

test("POST /api/company leaves the new company with its main warehouse once the job runs", async () => {
  const runtime = createEventBusRuntime(true);
  events.__yoyosEvents = runtime;
  await runtime.provider.start();
  const registered = await bootstrapEventHandlers(runtime.provider, [createMainPlaces])();
  if (!registered.success) throw new Error(registered.error.message);
  try {
    const cookie = await verifiedSession();
    const response = await post("/api/company", { name: "Tienda principal", country: "PE" }, cookie);
    expect(response.status).toBe(201);
    const { companyId } = await response.json();
    companies.push(companyId);
    await expect.poll(async () => (await mainWarehouses(companyId)).length, { timeout: 15_000 }).toBe(1);
    expect(await mainWarehouses(companyId)).toMatchObject([{ name: "Principal" }]);
    const [warehouse] = await mainWarehouses(companyId);
    expect(await withTenantIsolation(companyId, async () => await prisma.branch.findMany({ where: { companyId } }))).toMatchObject([{ isMain: true, warehouseId: warehouse!.id }]);
    // An account that is already linked answers 200 and publishes nothing more.
    expect((await post("/api/company", { name: "Otra", country: "PE" }, cookie)).status).toBe(200);
  } finally { await registered.data(); await runtime.provider.stop(); }
});

test("POST /api/company still answers 201 and logs company_created_publish_failed when the event cannot be published", async () => {
  const logged = vi.spyOn(log, "error").mockImplementation(() => undefined);
  events.__yoyosEvents = { publishEvent: async () => err({ code: "EVENT_BUS_UNAVAILABLE", message: "down" }) } as unknown as Runtime;
  const response = await post("/api/company", { name: "Sin evento", country: "PE" }, await verifiedSession());
  expect(response.status).toBe(201);
  const { companyId } = await response.json();
  companies.push(companyId);
  expect(logged).toHaveBeenCalledWith(expect.objectContaining({ event: "company_created_publish_failed", companyId }), "company_created_publish_failed");
  expect(await mainWarehouses(companyId)).toHaveLength(0);
});
