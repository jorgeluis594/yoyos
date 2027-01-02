import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { Prisma } from "@prisma/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import type { messagingConnection as MessagingConnection } from "@core/src/features/messaging-connection/composition";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("These tests require administrative test credentials");
const verifyToken = "test-notice-verify-token";

let fake: FakeMeta;
let messagingConnection: typeof MessagingConnection;
let server: Server;
let address: string;
const admin = new pg.Client({ connectionString: adminUrl });
const companies: CompanyId[] = [];
const logged: Record<string, unknown>[] = [];

beforeAll(async () => {
  await admin.connect();
  fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  vi.stubEnv("META_APP_ID", fakeMetaCredentials.appId);
  vi.stubEnv("META_APP_SECRET", fakeMetaCredentials.appSecret);
  vi.stubEnv("META_SIGNUP_CONFIGURATION_ID", fakeMetaCredentials.configurationId);
  vi.stubEnv("META_NOTICE_VERIFY_TOKEN", verifyToken);
  ({ messagingConnection } = await import("@core/src/features/messaging-connection/composition"));
  // The whole application, so the mount and its body parser are the real ones.
  const { app } = await import("@core/src/app");
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/messaging-channel/notices`;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fake.close();
  await admin.end();
});
beforeEach(() => {
  fake.reset();
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  fake.script.accountId = String(randomInt(1_000_000_000, 2_000_000_000));
  logged.length = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(log, level).mockImplementation(((entry: Record<string, unknown>) => { logged.push(entry); }) as never);
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.messagingConnection.deleteMany();
    await admin.query(`DELETE FROM "BusinessFeature" WHERE "companyId" = $1`, [companyId]);
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

async function connectedCompany() {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Tienda Demo", country: "PE" } }); });
  await admin.query(`INSERT INTO "BusinessFeature" ("companyId", "feature") VALUES ($1, 'official_whatsapp')`, [companyId]);
  const connected = await messagingConnection.connect({ code: "code", externalAccountId: fake.script.accountId, externalNumberId: fake.script.numberId }, { companyId, userId: randomUUID() as UserId });
  expect(connected.success).toBe(true);
  return companyId;
}

const row = (companyId: CompanyId) => withTenantIsolation(companyId, async () => await prisma.messagingConnection.findUniqueOrThrow({ where: { companyId } }));
const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;
const notice = (value: unknown, time: number | null = inSeconds(60), field = "account_update") =>
  JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: fake.script.accountId, ...time === null ? {} : { time }, changes: [{ field, value }] }] });
const sign = (body: string, secret: string = fakeMetaCredentials.appSecret) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const send = (body: string, signature: string | null = sign(body)) =>
  fetch(address, { method: "POST", headers: { "content-type": "application/json", ...signature === null ? {} : { "x-hub-signature-256": signature } }, body });
const events = () => logged.map((entry) => entry.event).filter((event) => event !== "http_request_completed");

test("answers the address check only with the right token", async () => {
  const check = (token: string) => fetch(`${address}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=1158201444`);
  const right = await check(verifyToken);
  expect([right.status, right.headers.get("content-type"), await right.text()]).toEqual([200, "text/plain; charset=utf-8", "1158201444"]);
  const wrong = await check("another");
  expect(wrong.status).toBe(403);
  expect(await wrong.text()).not.toContain("1158201444");
  expect(JSON.stringify(logged)).not.toContain(verifyToken);
});

test("a notice with a wrong or missing signature changes nothing and answers 403", async () => {
  const companyId = await connectedCompany();
  const before = await row(companyId);
  const body = notice({ event: "ACCOUNT_OFFBOARDED" });
  logged.length = 0;
  for (const [sent, signature] of [[`${body} `, sign(body)], [body, sign(body, "another-secret")], [body, null]] as const) expect((await send(sent, signature)).status).toBe(403);
  expect(await row(companyId)).toEqual(before);
  expect(logged.filter((entry) => entry.event === "messaging_notice_refused").map((entry) => entry.reason)).toEqual(["wrong_signature", "wrong_signature", "unsigned"]);
});

test("a signed cut disconnects the business and answers 200", async () => {
  const companyId = await connectedCompany();
  const time = inSeconds(15 * 24 * 3600);
  logged.length = 0;
  expect((await send(notice({ event: "ACCOUNT_OFFBOARDED" }, time))).status).toBe(200);
  expect(await row(companyId)).toMatchObject({ status: "disconnected", access: null, phoneNumber: `+${fake.script.displayPhoneNumber}`, disconnectedAt: new Date(time * 1000) });
  expect((await send(notice({ event: "PARTNER_REMOVED", waba_info: { waba_id: fake.script.accountId } }, time + 60))).status).toBe(200);
  expect((await row(companyId)).disconnectedAt).toEqual(new Date(time * 1000));
  const text = JSON.stringify(logged);
  for (const secret of [fake.script.displayPhoneNumber, fake.script.accountId, fakeMetaCredentials.appSecret]) expect(text).not.toContain(secret);
});

test("a message notice that cannot be read stores nothing and answers 200", async () => {
  const companyId = await connectedCompany();
  const before = await row(companyId);
  logged.length = 0;
  const body = notice({ messages: [{ from: "51999999999", text: { body: "Hola, ¿tienen talla M?" } }] }, null, "messages");
  expect((await send(body)).status).toBe(200);
  expect(await row(companyId)).toEqual(before);
  expect(events()).toEqual(["messaging_notice_invalid"]);
  expect(JSON.stringify(logged)).not.toContain("talla M");
});

test("an account that came back or a sending limit changes nothing", async () => {
  const companyId = await connectedCompany();
  const before = await row(companyId);
  logged.length = 0;
  for (const value of [{ event: "ACCOUNT_RECONNECTED" }, { event: "ACCOUNT_RESTRICTION", restriction_info: [{ restriction_type: "RESTRICTED_BIZ_INITIATED_MESSAGING", expiration: inSeconds(3 * 24 * 3600) }] }]) {
    expect((await send(notice(value))).status).toBe(200);
  }
  expect(await row(companyId)).toEqual(before);
  expect(events()).toEqual([]);
});

test("a proven body that cannot be read answers 200 and logs an error", async () => {
  expect((await send("not json")).status).toBe(200);
  expect(logged).toContainEqual({ event: "messaging_notice_invalid", invalidCount: 1 });
});

test("answers 503 when the database is not available and applies the cut when it is sent again", async () => {
  const companyId = await connectedCompany();
  const body = notice({ event: "ACCOUNT_DELETED" });
  const stopped = vi.spyOn(systemPrisma, "$queryRaw").mockRejectedValue(new Prisma.PrismaClientInitializationError("Cannot reach the database server", "test"));
  logged.length = 0;
  expect((await send(body)).status).toBe(503);
  expect(events()).toEqual(["messaging_connection_cut_failed"]);
  stopped.mockRestore();
  expect(await row(companyId)).toMatchObject({ status: "connected" });
  expect((await send(body)).status).toBe(200);
  expect(await row(companyId)).toMatchObject({ status: "disconnected" });
});

test("a connection lost during a query answers 503 and the other cuts of the delivery still apply", async () => {
  const account = fake.script.accountId;
  const first = await connectedCompany();
  fake.script.accountId = String(randomInt(2_000_000_000, 3_000_000_000));
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  const second = await connectedCompany();
  const entry = (id: string) => ({ id, time: inSeconds(60), changes: [{ field: "account_update", value: { event: "ACCOUNT_DELETED" } }] });
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [entry(account), entry(fake.script.accountId)] });
  vi.spyOn(systemPrisma, "$queryRaw").mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
  logged.length = 0;
  expect((await send(body)).status).toBe(503);
  expect(events()).toEqual(["messaging_connection_cut_failed", "messaging_connection_cut"]);
  expect(await row(first)).toMatchObject({ status: "connected" });
  expect(await row(second)).toMatchObject({ status: "disconnected" });
});
