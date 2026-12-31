import { randomInt, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import type { cutMessagingConnection as CutMessagingConnection, messagingConnection as MessagingConnection } from "@core/src/features/messaging-connection/composition";
import * as repository from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { businessEraser } from "@core/src/features/account-deletion/composition";
import { runDeletionCommand } from "@core/src/features/account-deletion/presentation/deletion-command";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("These tests require administrative test credentials");

let fake: FakeMeta;
let messagingConnection: typeof MessagingConnection;
let cutMessagingConnection: typeof CutMessagingConnection;
const companies: CompanyId[] = [];
const logged: unknown[] = [];

beforeAll(async () => {
  fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  vi.stubEnv("META_APP_ID", fakeMetaCredentials.appId);
  vi.stubEnv("META_APP_SECRET", fakeMetaCredentials.appSecret);
  vi.stubEnv("META_SIGNUP_CONFIGURATION_ID", fakeMetaCredentials.configurationId);
  ({ messagingConnection, cutMessagingConnection } = await import("@core/src/features/messaging-connection/composition"));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fake.close();
});
beforeEach(() => {
  fake.reset();
  // A number is unique across businesses and the database is shared by the suites.
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  logged.length = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(log, level).mockImplementation(((entry: unknown) => { logged.push(entry); }) as never);
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.messagingConnection.deleteMany();
    await prisma.messagingNumberMark.deleteMany();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try { await admin.query(`DELETE FROM "BusinessFeature" WHERE "companyId" = $1`, [companyId]); } finally { await admin.end(); }
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

async function company(name = "Tienda Demo") {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name, country: "PE" } }); });
  return { companyId, userId: randomUUID() as UserId };
}

const input = () => ({ code: "signup-code-secret", externalAccountId: fake.script.accountId, externalNumberId: fake.script.numberId });
const rows = (companyId: CompanyId) => withTenantIsolation(companyId, async () => await prisma.messagingConnection.findMany());
const number = () => `+${fake.script.displayPhoneNumber}`;
/** A new provider account, so the cuts of one test reach only its companies. */
const newAccount = () => { fake.script.accountId = String(randomInt(1_000_000_000, 2_000_000_000)); };
async function switchOn(companyId: CompanyId) {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try { await admin.query(`INSERT INTO "BusinessFeature" ("companyId", "feature") VALUES ($1, 'official_whatsapp')`, [companyId]); } finally { await admin.end(); }
}
const noticeCut = (cutAt: Date) => cutMessagingConnection({ externalAccountId: fake.script.accountId, cutAt });
const later = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000);
/** What a proven notice leaves, written directly. */
const cut = (companyId: CompanyId, at = new Date("2027-01-14T15:00:00Z")) => withTenantIsolation(companyId, async () =>
  await prisma.messagingConnection.updateMany({ data: { status: "disconnected", access: null, disconnectedAt: at } }));

test("saves one connection per company and replaces it with a new id", async () => {
  const demo = await company();
  const first = await messagingConnection.connect(input(), demo);
  expect(first).toMatchObject({ success: true, data: { phoneNumber: number() } });
  const [stored] = await rows(demo.companyId);
  expect(stored).toMatchObject({ status: "connected", phoneNumber: number(), externalAccountId: "900100200", externalNumberId: "700800900", disconnectedAt: null });
  expect(Buffer.from(stored.access!).includes(Buffer.from(fake.accessTokens[0]))).toBe(false);
  expect(await messagingConnection.read(demo)).toEqual(ok({ kind: "connected", phoneNumber: number(), connectedAt: stored.connectedAt }));

  const second = await messagingConnection.connect(input(), demo);
  const after = await rows(demo.companyId);
  expect(after).toHaveLength(1);
  expect(after[0].id).not.toBe(stored.id);
  expect(second.success && second.data.connectionId).toBe(after[0].id);
});

test("two tabs of one company connect and the last one wins with one row", async () => {
  const demo = await company();
  // Connected once before: two first connections at the same instant can rarely refuse one tab, an accepted limit.
  await messagingConnection.connect(input(), demo);
  const results = await Promise.all([messagingConnection.connect(input(), demo), messagingConnection.connect(input(), demo)]);
  expect(results.map((result) => result.success)).toEqual([true, true]);
  expect(await rows(demo.companyId)).toHaveLength(1);
});

test("two companies that connect the same number at once leave one connected and refuse the other", async () => {
  for (let round = 0; round < 3; round += 1) {
    fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
    const [demo, other] = [await company(), await company("B")];
    const results = await Promise.all([messagingConnection.connect(input(), demo), messagingConnection.connect(input(), other)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.find((result) => !result.success)).toMatchObject({ error: { code: "NUMBER_TAKEN" } });
    expect((await rows(demo.companyId)).length + (await rows(other.companyId)).length).toBe(1);
  }
});

test("a number whose connection was cut can be connected by another company", async () => {
  const [demo, other] = [await company(), await company("B")];
  await messagingConnection.connect(input(), demo);
  await cut(demo.companyId);
  expect((await messagingConnection.connect(input(), other)).success).toBe(true);
  expect(await rows(demo.companyId)).toMatchObject([{ status: "disconnected", phoneNumber: number() }]);
  expect(await rows(other.companyId)).toMatchObject([{ status: "connected", phoneNumber: number() }]);
});

test("a failed attempt against a held number changes neither company", async () => {
  const [demo, other] = [await company(), await company("B")];
  await messagingConnection.connect(input(), demo);
  const heldNumber = fake.script.displayPhoneNumber;
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  await messagingConnection.connect(input(), other);
  await cut(other.companyId);
  const before = [await rows(demo.companyId), await rows(other.companyId)];

  fake.script.displayPhoneNumber = heldNumber;
  expect(await messagingConnection.connect(input(), other)).toMatchObject({ success: false, error: { code: "NUMBER_TAKEN" } });
  expect([await rows(demo.companyId), await rows(other.companyId)]).toEqual(before);
});

test.each(["oauth/access_token", "700800900", "subscribed_apps"])("a provider failure at %s leaves a cut connection as it was, and no row when there was none", async (path) => {
  const [demo, fresh] = [await company(), await company("B")];
  await messagingConnection.connect(input(), demo);
  await cut(demo.companyId);
  const before = await rows(demo.companyId);
  fake.script.override = (request) => request.path.endsWith(path) ? { kind: "status", status: 500 } : null;
  for (const business of [demo, fresh]) expect(await messagingConnection.connect(input(), business)).toMatchObject({ success: false, error: { code: "PROVIDER_UNAVAILABLE" } });
  expect(await rows(demo.companyId)).toEqual(before);
  expect(await rows(fresh.companyId)).toEqual([]);
});

test("a cut deletes the access and keeps the number and its date", async () => {
  newAccount();
  const demo = await company();
  await switchOn(demo.companyId);
  await messagingConnection.connect(input(), demo);
  const [connected] = await rows(demo.companyId);
  const cutAt = later(connected.connectedAt, 15 * 24 * 3600);
  expect(await noticeCut(cutAt)).toEqual(ok({ cut: 1 }));
  expect(await rows(demo.companyId)).toMatchObject([{ id: connected.id, status: "disconnected", access: null, phoneNumber: number(), connectedAt: connected.connectedAt, disconnectedAt: cutAt }]);
  expect(await messagingConnection.read(demo)).toEqual(ok({ kind: "disconnected", phoneNumber: number(), disconnectedAt: cutAt }));
});

test("the second notice of a cut keeps the first date", async () => {
  newAccount();
  const demo = await company();
  await switchOn(demo.companyId);
  await messagingConnection.connect(input(), demo);
  const cutAt = later((await rows(demo.companyId))[0].connectedAt, 60);
  await noticeCut(cutAt);
  const before = await rows(demo.companyId);
  expect(await noticeCut(cutAt)).toEqual(ok({ cut: 0 }));
  expect(await noticeCut(later(cutAt, 60))).toEqual(ok({ cut: 0 }));
  expect(await rows(demo.companyId)).toEqual(before);
});

test("a cut older than the connection or of the same instant leaves it connected", async () => {
  newAccount();
  const demo = await company();
  await switchOn(demo.companyId);
  await messagingConnection.connect(input(), demo);
  const before = await rows(demo.companyId);
  for (const cutAt of [later(before[0].connectedAt, -300), before[0].connectedAt]) expect(await noticeCut(cutAt)).toEqual(ok({ cut: 0 }));
  expect(await rows(demo.companyId)).toEqual(before);
});

test("an old cut repeated after another company connected the same account changes neither", async () => {
  newAccount();
  const [demo, other] = [await company(), await company("B")];
  await switchOn(demo.companyId);
  await switchOn(other.companyId);
  await messagingConnection.connect(input(), demo);
  const cutAt = later((await rows(demo.companyId))[0].connectedAt, 1);
  await noticeCut(cutAt);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await messagingConnection.connect(input(), other);
  const before = [await rows(demo.companyId), await rows(other.companyId)];
  expect(await noticeCut(cutAt)).toEqual(ok({ cut: 0 }));
  expect([await rows(demo.companyId), await rows(other.companyId)]).toEqual(before);
});

test("a cut leaves a company with the feature off as it was and cuts the other one of the account", async () => {
  newAccount();
  const [off, on] = [await company(), await company("B")];
  await switchOn(on.companyId);
  await messagingConnection.connect(input(), off);
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  await messagingConnection.connect(input(), on);
  const before = await rows(off.companyId);
  expect(await noticeCut(later(new Date(), 60))).toEqual(ok({ cut: 1 }));
  expect(await rows(off.companyId)).toEqual(before);
  expect(await rows(on.companyId)).toMatchObject([{ status: "disconnected" }]);
});

test("disconnecting deletes the row, and after a cut leaves the cut as it was", async () => {
  const demo = await company();
  await messagingConnection.connect(input(), demo);
  expect(await messagingConnection.disconnect(demo)).toEqual(ok({ disconnected: true }));
  expect(await rows(demo.companyId)).toEqual([]);
  expect(await messagingConnection.disconnect(demo)).toEqual(ok({ disconnected: false }));

  await messagingConnection.connect(input(), demo);
  await cut(demo.companyId);
  const before = await rows(demo.companyId);
  expect(await messagingConnection.disconnect(demo)).toEqual(ok({ disconnected: false }));
  expect(await rows(demo.companyId)).toEqual(before);
  expect(await messagingConnection.read(demo)).toEqual(ok({ kind: "disconnected", phoneNumber: number(), disconnectedAt: new Date("2027-01-14T15:00:00Z") }));
});

test("a company cannot read, cut or delete the connection of another", async () => {
  const [demo, other] = [await company(), await company("B")];
  await messagingConnection.connect(input(), demo);
  expect(await messagingConnection.read(other)).toEqual(ok({ kind: "not_connected" }));
  await cut(other.companyId);
  expect(await messagingConnection.disconnect(other)).toEqual(ok({ disconnected: false }));
  expect(await withTenantIsolation(other.companyId, () => repository.deleteConnected(new Date()))).toEqual(ok(null));
  expect(await rows(demo.companyId)).toMatchObject([{ status: "connected" }]);
});

test("a screen read that finds the database row invalid is not «not connected»", async () => {
  const demo = await company();
  await messagingConnection.connect(input(), demo);
  await withTenantIsolation(demo.companyId, async () => await prisma.messagingConnection.updateMany({ data: { phoneNumber: "unreadable" } }));
  expect(await messagingConnection.read(demo)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

test("no log of a connection contains the code, the access, the number or an identifier of the provider", async () => {
  const [demo, other] = [await company(), await company("B")];
  await messagingConnection.connect(input(), demo);
  await messagingConnection.connect(input(), other);
  fake.script.isOnBizApp = null;
  await messagingConnection.connect(input(), demo);
  await messagingConnection.disconnect(demo);
  expect(logged.map((entry) => (entry as { event: string }).event)).toEqual([
    "messaging_connection_connected", "messaging_connection_rejected", "messaging_connection_connect_failed", "messaging_connection_disconnected",
  ]);
  const text = JSON.stringify(logged);
  for (const secret of ["signup-code-secret", "fake-meta-access", fake.script.displayPhoneNumber, "900100200", "700800900", fakeMetaCredentials.appSecret]) expect(text).not.toContain(secret);
});

test("the values for the signup window are public ones only", () => {
  expect(messagingConnection.signup).toEqual({ appId: fakeMetaCredentials.appId, configurationId: fakeMetaCredentials.configurationId, apiVersion: "v27.0" });
});

test("the account lookup of a notice returns only the connected companies of that account", async () => {
  const [demo, other] = [await company(), await company("B")];
  fake.script.accountId = String(randomInt(1_000_000_000, 2_000_000_000));
  await messagingConnection.connect(input(), demo);
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  await messagingConnection.connect(input(), other);
  await cut(other.companyId);
  const found = await withTenantIsolation(demo.companyId, async () => await prisma.$queryRaw<{ companyId: string; connectionId: string }[]>`SELECT "companyId", "connectionId" FROM public.find_connected_messaging_accounts(${fake.script.accountId})`);
  expect(found).toEqual([{ companyId: demo.companyId, connectionId: (await rows(demo.companyId))[0].id }]);
});

test("deleting a business deletes its connection and frees the number", async () => {
  const [demo, other] = [await company(), await company("B")];
  await messagingConnection.connect(input(), demo);
  const output: string[] = [];
  const code = await runDeletionCommand({
    args: ["business", demo.companyId], accounts: undefined as never, businesses: businessEraser(adminUrl),
    ask: async () => "Tienda Demo", print: (text) => output.push(text), fail: (text) => output.push(text),
  });
  expect(output.join("\n")).toContain("MessagingConnection: 1");
  expect(code).toBe(0);
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    expect((await admin.query(`SELECT 1 FROM "MessagingConnection" WHERE "companyId" = $1`, [demo.companyId])).rowCount).toBe(0);
  } finally { await admin.end(); }
  expect((await messagingConnection.connect(input(), other)).success).toBe(true);
});
