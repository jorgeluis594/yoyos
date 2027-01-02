import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const companyId = randomUUID();
const people: string[] = [];

const call = (path: string, cookie: string, body?: string, method = "GET") => fetch(`${base}${path}`, {
  method, headers: { origin, cookie, ...body === undefined ? {} : { "content-type": "application/json" } }, body });

async function member(companyRole: "admin" | "seller"): Promise<string> {
  const email = `cap-${randomUUID()}@example.test`;
  expect((await call("/api/auth/sign-up/email", "", JSON.stringify({ name: companyRole, email, password }), "POST")).status).toBe(200);
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole } });
  people.push(id);
  const login = await call("/api/auth/sign-in/email", "", JSON.stringify({ email, password }), "POST");
  return login.headers.get("set-cookie")?.split(";")[0] ?? "";
}

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await prisma.sellerDiscountCap.deleteMany();
    await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
  await new Promise((resolve) => server.close(resolve));
});

test("an administrator reads and saves the cap, a seller is refused, and an old version is a conflict", async () => {
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "Cap", country: "PE" } }); });
  const [admin, seller] = [await member("admin"), await member("seller")];
  const url = "/api/discounts/seller-cap";
  const answer = async (response: Response) => [response.status, await response.json()];
  const put = (cookie: string, body: unknown) => call(url, cookie, typeof body === "string" ? body : JSON.stringify(body), "PUT");

  const read = await call(url, admin);
  expect(read.headers.get("cache-control")).toBe("no-store");
  expect(await answer(read)).toEqual([200, { percent: null, version: 0 }]);
  expect(await answer(await put(admin, { percent: 10, version: 0 }))).toEqual([200, { percent: 10, version: 1 }]);
  expect(await answer(await put(admin, { percent: 20, version: 0 }))).toMatchObject([409, { code: "DISCOUNT_CHANGED" }]);
  for (const body of [{ percent: 101, version: 1 }, { percent: 10 }, "{"]) expect(await answer(await put(admin, body))).toMatchObject([400, { code: "INVALID_INPUT" }]);
  expect(await answer(await call(url, seller))).toMatchObject([403, { code: "PERMISSION_DENIED" }]);
  expect(await answer(await put(seller, { percent: 50, version: 1 }))).toMatchObject([403, { code: "PERMISSION_DENIED" }]);
  expect(await answer(await call(url, admin))).toEqual([200, { percent: 10, version: 1 }]);
});
