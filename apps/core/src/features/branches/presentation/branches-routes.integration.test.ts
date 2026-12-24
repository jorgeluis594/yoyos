import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { branchesHeader } from "@shared/contracts/branches";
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
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const companies: CompanyId[] = [];
const people: string[] = [];
const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

const inTenant = <T>(companyId: CompanyId, work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());
const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST", headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method, headers: { origin, cookie, ...headers, ...body === undefined ? {} : { "content-type": "application/json" } },
    ...body === undefined ? {} : { body: JSON.stringify(body) } });
const answer = async (response: Response) => [response.status, (await response.json()).code];
const newEmail = () => `places-${randomUUID()}@example.test`;

type Person = Readonly<{ userId: string; email: string; cookie: string }>;

async function account(email = newEmail()): Promise<Person> {
  await call("/api/auth/sign-up/email", "", { name: "Person", email, password });
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true } });
  people.push(id);
  const login = await call("/api/auth/sign-in/email", "", { email, password });
  return { userId: id, email, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function join(companyId: CompanyId, companyRole: "admin" | "seller"): Promise<Person> {
  const person = await account();
  await systemPrisma.user.update({ where: { id: person.userId }, data: { companyId, companyRole } });
  return person;
}

/** A business with its main places and an administrator. */
async function store(withFeature = true) {
  const id = randomUUID() as CompanyId;
  companies.push(id);
  await inTenant(id, async () => { await prisma.company.create({ data: { id, name: "Kira Store", country: "PE" } }); await seedMainPlaces(); return null; });
  if (withFeature) await switches.setFeature(id, branchesFeature, true);
  return { id, rosa: await join(id, "admin") };
}

const places = async (person: Person) => (await call("/api/places", person.cookie)).json();
const createWarehouse = (person: Person, name: string, id: string = randomUUID()) => call("/api/places/warehouses", person.cookie, { id, name });
const createBranch = (person: Person, name: string, warehouseId: string, id: string = randomUUID()) =>
  call("/api/places/branches", person.cookie, { id, name, address: "", phone: "", warehouseId });

afterAll(async () => {
  for (const id of companies) await inTenant(id, async () => {
    await prisma.teamInvitation.deleteMany(); await prisma.branchAssignment.deleteMany(); await prisma.warehouseAssignment.deleteMany(); return null;
  });
  await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
  for (const id of companies) {
    await switches.setFeature(id, branchesFeature, false);
    await inTenant(id, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id } }); return null; });
  }
  server.close();
});

test("creating a branch twice with one id leaves one", async () => {
  const { rosa } = await store();
  const warehouseId = randomUUID();
  for (let time = 0; time < 2; time += 1) expect((await createWarehouse(rosa, "Miraflores", warehouseId)).status).toBe(200);
  const branchId = randomUUID();
  for (let time = 0; time < 2; time += 1) expect((await createBranch(rosa, "Miraflores", warehouseId, branchId)).status).toBe(200);
  expect(await answer(await createBranch(rosa, " miraflóres ", warehouseId))).toEqual([409, "NAME_TAKEN"]);
  expect(await answer(await createWarehouse(rosa, "MIRAFLORES"))).toEqual([409, "NAME_TAKEN"]);
  const listed = await places(rosa);
  expect(listed.branches.map((branch: { name: string }) => branch.name)).toEqual(["Principal", "Miraflores"]);
  expect(listed.warehouses).toMatchObject([{ name: "Principal", branches: ["Principal"], hasMovements: false, hasStock: false },
    { name: "Miraflores", branches: ["Miraflores"] }]);
  expect((await call(`/api/places/branches/${branchId}`, rosa.cookie, { name: "Surco", address: "Av. 1", phone: "", warehouseId: listed.warehouses[0].id }, "PUT")).status).toBe(200);
  expect((await places(rosa)).branches[1]).toMatchObject({ name: "Surco", address: "Av. 1", phone: null, warehouse: { name: "Principal" } });
});

test("branch 21 is refused", async () => {
  const { id, rosa } = await store();
  const warehouseId = (await places(rosa)).warehouses[0].id;
  await inTenant(id, () => prisma.branch.createMany({ data: Array.from({ length: 19 }, (_, index) =>
    ({ id: randomUUID(), name: `Tienda ${index}`, nameKey: `tienda${index}`, warehouseId, isMain: false })) }));
  expect(await answer(await createBranch(rosa, "Una más", warehouseId))).toEqual([409, "LIMIT_REACHED"]);
});

test("a branch or warehouse of another business behaves as nonexistent", async () => {
  const own = await store();
  const other = await store();
  const listed = await places(other.rosa);
  const [branch, warehouse] = [listed.branches[0].id, listed.warehouses[0].id];
  expect(await answer(await createBranch(own.rosa, "Surco", warehouse))).toEqual([404, "WAREHOUSE_NOT_FOUND"]);
  expect(await answer(await call(`/api/places/branches/${branch}`, own.rosa.cookie, { name: "Mía", address: "", phone: "", warehouseId: (await places(own.rosa)).warehouses[0].id }, "PUT")))
    .toEqual([404, "BRANCH_NOT_FOUND"]);
  expect(await answer(await call(`/api/places/warehouses/${warehouse}`, own.rosa.cookie, { name: "Mío" }, "PUT"))).toEqual([404, "WAREHOUSE_NOT_FOUND"]);
  const ana = await join(own.id, "seller");
  expect(await answer(await call(`/api/team/members/${ana.userId}/role`, own.rosa.cookie, { role: "seller", branchIds: [branch] }, "PUT"))).toEqual([404, "PLACE_NOT_FOUND"]);
  expect((await places(other.rosa)).warehouses[0].name).toBe("Principal");
});

test("with the feature off the places are not managed, and switching it on shows every seller in the main branch", async () => {
  const { id, rosa } = await store(false);
  expect(await answer(await call("/api/places", rosa.cookie))).toEqual([403, "FEATURE_OFF"]);
  const sellers = [await join(id, "seller"), await join(id, "seller"), await join(id, "seller")];
  const main = (await inTenant(id, () => prisma.branch.findFirstOrThrow({ where: { isMain: true } }))).id;
  // What the migration did for the sellers that were already there.
  await inTenant(id, () => prisma.branchAssignment.createMany({ data: sellers.map((seller) => ({ userId: seller.userId, branchId: main })) }));
  expect((await (await call("/api/team", rosa.cookie)).json()).places).toBeNull();
  await switches.setFeature(id, branchesFeature, true);
  const team = await (await call("/api/team", rosa.cookie)).json();
  expect(team.places.branches).toEqual([{ id: main, name: "Principal", isMain: true }]);
  expect(team.members.filter((member: { role: string }) => member.role === "seller").map((member: { branchIds: string[] }) => member.branchIds)).toEqual([[main], [main], [main]]);
});

test("an almacenero invitation reads as seller without the header, and joining gives the role and the warehouses", async () => {
  const { id, rosa } = await store();
  const warehouseId = (await places(rosa)).warehouses[0].id;
  const email = newEmail();
  expect(await answer(await call("/api/team/invitations", rosa.cookie, { email, role: "warehouse_keeper", language: "es" }))).toEqual([400, "PLACES_REQUIRED"]);
  expect((await call("/api/team/invitations", rosa.cookie, { email, role: "warehouse_keeper", language: "es", warehouseIds: [warehouseId] })).status).toBe(200);
  const pedro = await account(email);
  const roleSeen = async (headers?: Record<string, string>) => (await (await call("/api/invitations", pedro.cookie, undefined, "GET", headers)).json()).invitations[0].role;
  expect(await roleSeen()).toBe("seller");
  expect(await roleSeen({ [branchesHeader]: "1" })).toBe("warehouse_keeper");
  expect((await call("/api/invitations/join", pedro.cookie, { companyId: id })).status).toBe(200);
  expect((await systemPrisma.user.findUniqueOrThrow({ where: { id: pedro.userId } })).companyRole).toBe("warehouse_keeper");
  expect(await inTenant(id, () => prisma.warehouseAssignment.findMany({ select: { userId: true, warehouseId: true } }))).toEqual([{ userId: pedro.userId, warehouseId }]);
});

test("a seller who joins without a chosen branch belongs to the main one", async () => {
  const { id, rosa } = await store(false);
  const email = newEmail();
  expect((await call("/api/team/invitations", rosa.cookie, { email, role: "seller", language: "es" })).status).toBe(200);
  const ana = await account(email);
  expect((await call("/api/invitations/join", ana.cookie, { companyId: id })).status).toBe(200);
  const main = (await inTenant(id, () => prisma.branch.findFirstOrThrow({ where: { isMain: true } }))).id;
  expect(await inTenant(id, () => prisma.branchAssignment.findMany({ select: { userId: true, branchId: true } }))).toEqual([{ userId: ana.userId, branchId: main }]);
});
