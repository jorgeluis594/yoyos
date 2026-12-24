import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { app } from "@core/src/app";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const headers = { origin: process.env.BETTER_AUTH_URL ?? "http://localhost:3000", "content-type": "application/json" };
const password = "test-password-123";
const companyId = randomUUID() as CompanyId;
const miraflores = randomUUID();
let userId = "";

const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

/** A verified seller of the store, assigned to Miraflores. */
async function seller(): Promise<string> {
  const email = `workplaces-${randomUUID()}@example.test`;
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers, body: JSON.stringify({ name: "Ana", email, password }) });
  userId = (await signup.json()).user.id as string;
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    await seedMainPlaces();
    const warehouse = await prisma.warehouse.create({ data: { id: miraflores, name: "Miraflores", nameKey: "miraflores" } });
    await prisma.branch.create({ data: { id: miraflores, name: "Miraflores", nameKey: "miraflores", warehouseId: warehouse.id, isMain: false } });
    await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "seller" } });
    await prisma.branchAssignment.create({ data: { userId, branchId: miraflores } });
  });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers, body: JSON.stringify({ email, password }) });
  return login.headers.get("set-cookie")?.split(";")[0] ?? "";
}

afterAll(async () => {
  await switches.setFeature(companyId, branchesFeature, false);
  await withTenantIsolation(companyId, async () => {
    await prisma.branchAssignment.deleteMany();
    await prisma.branch.deleteMany();
    await prisma.warehouse.deleteMany();
    await systemPrisma.user.deleteMany({ where: { id: userId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  server.close();
});

test("answers where the person works, and only the main branch while the feature is off", async () => {
  const cookie = await seller();
  const workplaces = async () => {
    const response = await fetch(`${base}/api/workplaces`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    return response.json();
  };
  expect(await workplaces()).toMatchObject({ enabled: false, branches: [{ id: companyId, name: "Principal", isMain: true, sellsHere: true }], warehouses: [{ id: expect.any(String), name: "Principal" }] });
  await switches.setFeature(companyId, branchesFeature, true);
  expect(await workplaces()).toMatchObject({ enabled: true, branches: [{ id: companyId, sellsHere: false }, { id: miraflores, name: "Miraflores", isMain: false, sellsHere: true }] });
});

test("refuses a request without a session", async () => {
  expect((await fetch(`${base}/api/workplaces`)).status).toBe(401);
});
