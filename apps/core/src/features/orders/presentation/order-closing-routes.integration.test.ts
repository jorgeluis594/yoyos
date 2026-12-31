import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { app } from "@core/src/app";
import { privateUserContext } from "@core/app/private-user-context";
import { action, loader as page } from "@core/app/routes/order-closing";
import { permissionsOf } from "@core/src/features/users";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const companies: CompanyId[] = [];
const people: string[] = [];

const inTenant = <T>(companyId: CompanyId, work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());
const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(`${base}${path}`, { method, headers: { origin, cookie, ...body === undefined ? {} : { "content-type": "application/json" } },
    ...body === undefined ? {} : { body: JSON.stringify(body) } });
const settings = "/api/order-closing";
const change = (cookie: string, closing: string) => call(settings, cookie, { version: 1, closing }, "PUT");
const read = async (cookie: string) => (await call(settings, cookie)).json();

async function person(companyId: CompanyId, companyRole: "admin" | "seller") {
  const email = `closing-${randomUUID()}@example.test`;
  await call("/api/auth/sign-up/email", "", { name: "Person", email, password });
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole } });
  people.push(id);
  const login = await call("/api/auth/sign-in/email", "", { email, password });
  return { userId: id as UserId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function store() {
  const id = randomUUID() as CompanyId;
  companies.push(id);
  await inTenant(id, () => prisma.company.create({ data: { id, name: "Kira Store", country: "PE" } }));
  return { id, admin: await person(id, "admin") };
}

afterAll(async () => {
  await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
  for (const id of companies) await inTenant(id, () => prisma.company.delete({ where: { id } }));
  server.close();
});

test("the closing endpoint refuses a seller without settings.manage and another company never sees the value", async () => {
  const kira = await store();
  const other = await store();
  expect(await read(kira.admin.cookie)).toEqual({ version: 1, closing: "confirmation_or_payment" });
  const saved = await change(kira.admin.cookie, "dispatch");
  expect([saved.status, saved.headers.get("cache-control"), await saved.json()]).toEqual([200, "no-store", { version: 1, closing: "dispatch" }]);
  // Saving the stored value again succeeds.
  expect((await change(kira.admin.cookie, "dispatch")).status).toBe(200);
  expect(await read(kira.admin.cookie)).toEqual({ version: 1, closing: "dispatch" });
  expect(await read(other.admin.cookie)).toEqual({ version: 1, closing: "confirmation_or_payment" });
  expect((await change(kira.admin.cookie, "delivery")).status).toBe(400);
  expect((await call(settings, "")).status).toBe(401);

  const seller = await person(kira.id, "seller");
  for (const response of [await call(settings, seller.cookie), await change(seller.cookie, "confirmation_or_payment")])
    expect([response.status, (await response.json()).code]).toEqual([403, "PERMISSION_DENIED"]);
  expect(await read(kira.admin.cookie)).toEqual({ version: 1, closing: "dispatch" });

  const context = (role: "admin" | "seller") => ({ get: (key: unknown) => key === privateUserContext
    ? { permissions: permissionsOf(role), features: [], company: { id: kira.id, name: "Kira Store", country: "PE" }, user: { id: kira.admin.userId, name: "Rosa" } }
    : undefined });
  const request = () => new Request("http://localhost/es-PE/settings/order-closing", { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ version: 1, closing: "confirmation_or_payment" }) });
  await inTenant(kira.id, async () => {
    expect(await page({ context: context("admin") } as never)).toEqual({ version: 1, closing: "dispatch" });
    // Without the permission the page is refused, and its save returns to the page and stores nothing.
    await expect(page({ context: context("seller") } as never)).rejects.toMatchObject({ init: { status: 403 } });
    await expect(action({ context: context("seller"), request: request() } as never)).rejects.toMatchObject({ status: 302 });
    expect(await page({ context: context("admin") } as never)).toEqual({ version: 1, closing: "dispatch" });
  });
});
