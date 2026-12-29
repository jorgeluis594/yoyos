import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import type { LabelPrinter, PrinterIdentity } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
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
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const companyIds: CompanyId[] = [];
const userIds: string[] = [];
const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

const at = (value: string) => value as LocalNetworkAddress;
const xprinter: LabelPrinter = { adapter: "tspl", model: "XP-420B", connection: { kind: "network", address: at("192.168.1.50") } };
const tsc: LabelPrinter = { adapter: "tspl", model: "TD402S", connection: { kind: "bluetooth", address: "AA:BB:CC:DD:EE:FF", name: "TD402S" } };
const identity: PrinterIdentity = { kind: "serial", value: "E7Z123456" };
const brother: LabelPrinter = { adapter: "brother", model: "QL-810W", connection: { kind: "wifi", address: at("192.168.1.60"), identity } };

async function person(companyId: CompanyId, companyRole: "admin" | "seller" | "warehouse_keeper", branchIds: readonly string[] = []) {
  const email = `label-printer-${randomUUID()}@example.test`;
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Person", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  userIds.push(userId);
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole } });
  await withTenantIsolation(companyId, async () => {
    for (const branchId of branchIds) await prisma.branchAssignment.create({ data: { userId, branchId } });
  });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";

  const call = async (method: "GET" | "PUT" | "PATCH", path: string, body?: unknown) => {
    const response = await fetch(`${base}/api/label-printer${path}`, { method, headers: { ...json, cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
  };
  return {
    read: (branchId?: string) => call("GET", branchId ? `?branchId=${branchId}` : ""),
    save: (branchId: string | null, printer: unknown) => call("PUT", "", { branchId, printer }),
    refresh: (branchId: string | null, newAddress: string, of = identity) => call("PATCH", "/address", { branchId, identity: of, address: newAddress }),
  };
}

/** A store with «Principal», «Miraflores» and «Surco»; branches are switched on unless said otherwise. */
async function store(branchesOn = true) {
  const companyId = randomUUID() as CompanyId;
  companyIds.push(companyId);
  const [miraflores, surco] = [randomUUID(), randomUUID()];
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    await seedMainPlaces();
    for (const [id, name] of [[miraflores, "Miraflores"], [surco, "Surco"]] as const) {
      await prisma.warehouse.create({ data: { id, name, nameKey: name.toLowerCase() } });
      await prisma.branch.create({ data: { id, name, nameKey: name.toLowerCase(), warehouseId: id, isMain: false } });
    }
  });
  await switches.setFeature(companyId, branchesFeature, branchesOn);
  // The main branch has the company's id.
  return { companyId, main: companyId, miraflores, surco };
}

const rows = (companyId: string) => withTenantIsolation(companyId, async () =>
  await prisma.branchLabelPrinter.findMany({ orderBy: { branchId: "asc" } }));

afterAll(async () => {
  for (const companyId of companyIds) {
    await switches.setFeature(companyId, branchesFeature, false);
    await withTenantIsolation(companyId, async () => {
      await prisma.branchLabelPrinter.deleteMany();
      await prisma.branchAssignment.deleteMany();
      await prisma.branch.deleteMany();
      await prisma.warehouse.deleteMany();
      await systemPrisma.user.deleteMany({ where: { id: { in: userIds }, companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("a seller saves the printer of their branch and another seller of that branch reads it", async () => {
  const s = await store();
  const rosa = await person(s.companyId, "seller", [s.surco]);
  const luis = await person(s.companyId, "seller", [s.surco]);
  const expected = { branch: { id: s.surco, name: "Surco" }, printer: xprinter };
  // Rosa names no branch: she has only one.
  expect(await rosa.save(null, xprinter)).toMatchObject({ status: 200, cache: expect.stringContaining("no-store"), body: expected });
  expect(await luis.read()).toMatchObject({ status: 200, cache: expect.stringContaining("no-store"), body: expected });
});

test("keeps a different printer for each branch", async () => {
  const s = await store();
  const luis = await person(s.companyId, "seller", [s.miraflores, s.surco]);
  await luis.save(s.surco, xprinter);
  await luis.save(s.miraflores, tsc);
  expect((await luis.read(s.surco)).body.printer).toEqual(xprinter);
  expect((await luis.read(s.miraflores)).body.printer).toEqual(tsc);
});

test("without branches the printer is the main branch's, and it stays there when branches are switched on and off", async () => {
  const s = await store(false);
  const rosa = await person(s.companyId, "admin");
  expect((await rosa.save(null, xprinter)).body).toEqual({ branch: null, printer: xprinter });
  await switches.setFeature(s.companyId, branchesFeature, true);
  expect((await rosa.read(s.main)).body).toEqual({ branch: { id: s.main, name: "Principal" }, printer: xprinter });
  expect((await rosa.read(s.surco)).body.printer).toBeNull();
  await switches.setFeature(s.companyId, branchesFeature, false);
  // With the feature off the named branch is ignored.
  expect((await rosa.read(s.surco)).body).toEqual({ branch: null, printer: xprinter });
});

test("refuses with the same answer a branch of another company, an unknown one and one the seller is not assigned to, and writes nothing", async () => {
  const s = await store();
  const other = await store();
  const rosa = await person(s.companyId, "seller", [s.surco]);
  const answers = [];
  for (const branchId of [s.miraflores, other.surco, randomUUID()]) {
    answers.push(await rosa.read(branchId));
    answers.push(await rosa.save(branchId, xprinter));
  }
  for (const answer of answers) {
    expect(answer.status).toBe(409);
    expect(answer.body).toEqual(answers[0].body);
  }
  expect(answers[0].body.code).toBe("BRANCH_NOT_ALLOWED");
  expect(await rows(s.companyId)).toEqual([]);
  expect(await rows(other.companyId)).toEqual([]);
});

test("asks for the branch when the person has several and names none", async () => {
  const s = await store();
  const luis = await person(s.companyId, "seller", [s.miraflores, s.surco]);
  for (const answer of [await luis.read(), await luis.save(null, xprinter)])
    expect(answer).toMatchObject({ status: 400, body: { code: "BRANCH_REQUIRED" } });
  expect(await rows(s.companyId)).toEqual([]);
});

test("an administrator reads and saves the printer of any branch", async () => {
  const s = await store();
  const admin = await person(s.companyId, "admin");
  for (const branchId of [s.main, s.miraflores, s.surco]) {
    expect((await admin.save(branchId, tsc)).status).toBe(200);
    expect((await admin.read(branchId)).body.printer).toEqual(tsc);
  }
});

test("a warehouse keeper cannot read or save the store's printer", async () => {
  const s = await store();
  const keeper = await person(s.companyId, "warehouse_keeper");
  for (const answer of [await keeper.read(s.surco), await keeper.save(s.surco, xprinter), await keeper.refresh(s.surco, "192.168.1.70")])
    expect(answer).toMatchObject({ status: 403, body: { code: "PERMISSION_DENIED" } });
  expect(await rows(s.companyId)).toEqual([]);
});

test("refuses a public address and an unknown printer kind and keeps the previous printer", async () => {
  const s = await store();
  const rosa = await person(s.companyId, "seller", [s.surco]);
  await rosa.save(s.surco, xprinter);
  const refused = [
    { ...xprinter, connection: { kind: "network", address: "8.8.8.8" } },
    { ...xprinter, adapter: "zebra" },
    { ...xprinter, model: "QL-810W" },
    { ...xprinter, connection: brother.connection },
    { ...xprinter, extra: true },
  ];
  for (const printer of refused) expect(await rosa.save(s.surco, printer)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect((await rosa.read(s.surco)).body.printer).toEqual(xprinter);
});

test("two first saves at once both succeed and leave one of the two printers", async () => {
  const s = await store();
  const rosa = await person(s.companyId, "seller", [s.surco]);
  const luis = await person(s.companyId, "seller", [s.surco]);
  const answers = await Promise.all([rosa.save(s.surco, xprinter), luis.save(s.surco, tsc)]);
  expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
  expect(await rows(s.companyId)).toHaveLength(1);
  expect([xprinter, tsc]).toContainEqual((await rosa.read(s.surco)).body.printer);
});

test("updates the address of the same Brother and leaves a printer that replaced it untouched", async () => {
  const s = await store();
  const rosa = await person(s.companyId, "seller", [s.surco]);
  await rosa.save(s.surco, brother);
  expect(await rosa.refresh(s.surco, "192.168.1.70", { kind: "serial", value: "OTHER" })).toMatchObject({ status: 200, body: { updated: false } });
  expect(await rosa.refresh(s.surco, "192.168.1.70")).toMatchObject({ status: 200, cache: expect.stringContaining("no-store"), body: { updated: true } });
  expect((await rosa.read(s.surco)).body.printer).toEqual({ ...brother, connection: { ...brother.connection, address: "192.168.1.70" } });
  await rosa.save(s.surco, tsc);
  expect(await rosa.refresh(s.surco, "192.168.1.80")).toMatchObject({ status: 200, body: { updated: false } });
  expect((await rosa.read(s.surco)).body.printer).toEqual(tsc);
});

test("refuses an address update for another company's or an unassigned branch, or with a public address, and leaves the address as it was", async () => {
  const s = await store();
  const other = await store();
  const admin = await person(s.companyId, "admin");
  const outsider = await person(other.companyId, "admin");
  const rosa = await person(s.companyId, "seller", [s.surco]);
  await admin.save(s.miraflores, brother);
  await admin.save(s.surco, brother);
  for (const answer of [await rosa.refresh(s.miraflores, "192.168.1.70"), await outsider.refresh(s.miraflores, "192.168.1.70")])
    expect(answer).toMatchObject({ status: 409, body: { code: "BRANCH_NOT_ALLOWED" } });
  expect(await rosa.refresh(s.surco, "8.8.8.8")).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  for (const branchId of [s.miraflores, s.surco]) expect((await admin.read(branchId)).body.printer).toEqual(brother);
});

test("a stored printer that cannot be read is an error, not a store without a printer", async () => {
  const s = await store();
  const rosa = await person(s.companyId, "seller", [s.surco]);
  await withTenantIsolation(s.companyId, async () => await prisma.branchLabelPrinter.create({ data: { branchId: s.surco, printer: { adapter: "zebra" } } }));
  expect(await rosa.read(s.surco)).toMatchObject({ status: 500, body: { code: "INTERNAL_ERROR" } });
});
