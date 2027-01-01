import { randomInt, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { createEventBusRuntime } from "@core/src/composition/event-bus";
import { permissionsOf, type Role } from "@core/src/features/users/domain/role-permissions";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta, type FakeMetaRequest } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import type * as Composition from "@core/src/features/messaging-connection/composition";
import * as repository from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { registerMobileMessage } from "@core/src/features/chats/register-mobile-message";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("These tests require administrative test credentials");

const events = globalThis as typeof globalThis & { __yoyosEvents?: ReturnType<typeof createEventBusRuntime> };
const runtime = createEventBusRuntime();
let fake: FakeMeta;
let composition: typeof Composition;
let base: string;
let server: ReturnType<express.Express["listen"]>;
/** Who the next request is made by. */
let session: { companyId: CompanyId; userId: string; role: Role; features: string[] };
const companies: CompanyId[] = [];
const logged: unknown[] = [];

beforeAll(async () => {
  fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  vi.stubEnv("META_APP_ID", fakeMetaCredentials.appId);
  vi.stubEnv("META_APP_SECRET", fakeMetaCredentials.appSecret);
  vi.stubEnv("META_SIGNUP_CONFIGURATION_ID", fakeMetaCredentials.configurationId);
  composition = await import("@core/src/features/messaging-connection/composition");
  const { messagingNumberRoutes } = await import("@core/src/features/messaging-connection/presentation/number-routes");
  const { mobileMessageParser, mobileMessageRoutes } = await import("@core/src/features/chats/presentation/mobile-message-routes");
  events.__yoyosEvents = runtime;
  await runtime.provider.start();
  const app = express();
  app.use((_request, response, next) => {
    const { companyId, userId, role, features } = session;
    response.locals.auth = { status: "ready", permissions: permissionsOf(role), company: { id: companyId }, user: { id: userId }, features, sessionId: "session-1" };
    void withTenantIsolation(companyId, next);
  });
  app.use("/api/messages", mobileMessageParser, mobileMessageRoutes(registerMobileMessage, composition.messagingNumber.holdsPhoneMessage));
  app.use("/api/messaging-connection", express.json(), messagingNumberRoutes);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await runtime.provider.stop();
  delete events.__yoyosEvents;
  vi.unstubAllEnvs();
  await fake.close();
});
beforeEach(() => {
  fake.reset();
  // Numbers are unique across businesses and the database is shared by the suites.
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  fake.script.numberId = String(randomInt(1_000_000_000, 2_000_000_000));
  logged.length = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(log, level).mockImplementation(((entry: unknown) => { logged.push(entry); }) as never);
});
afterEach(async () => {
  vi.restoreAllMocks();
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    const ids = companies.splice(0);
    await admin.query(`DELETE FROM pgboss.job WHERE data->'payload'->>'companyId' = ANY($1)`, [ids]);
    for (const table of ["ChatMessage", "Chat", "Contact", "LinkedStoreNumber", "MessagingNumberMark", "MessagingConnection", "BusinessFeature"])
      await admin.query(`DELETE FROM "${table}" WHERE "companyId" = ANY($1)`, [ids]);
    await admin.query(`DELETE FROM "Company" WHERE id = ANY($1)`, [ids]);
  } finally { await admin.end(); }
});

async function company(name = "Kira Store", { feature = true } = {}) {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name, country: "PE" } }); });
  if (feature) {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try { await admin.query(`INSERT INTO "BusinessFeature" ("companyId", "feature") VALUES ($1, 'official_whatsapp')`, [companyId]); } finally { await admin.end(); }
  }
  return { companyId, userId: randomUUID() as UserId };
}

type Company = Awaited<ReturnType<typeof company>>;
const signIn = (of: Company, role: Role = "admin") => { session = { ...of, role, features: ["official_whatsapp"] }; };
const input = () => ({ code: "signup-code-secret", externalAccountId: fake.script.accountId, externalNumberId: fake.script.numberId });
const number = () => `+${fake.script.displayPhoneNumber}`;
const connect = async (of: Company) => expect((await composition.messagingConnection.connect(input(), of)).success).toBe(true);
const row = (of: Company) => withTenantIsolation(of.companyId, async () => await prisma.messagingConnection.findFirstOrThrow());
const marks = (of: Company) => withTenantIsolation(of.companyId, async () =>
  await prisma.messagingNumberMark.findMany({ orderBy: { at: "asc" }, select: { kind: true, externalNumberId: true, at: true } }));
/** The requests for contacts and history of this test's number. */
const syncs = () => fake.requests.filter((request) => request.path.endsWith(`/${fake.script.numberId}/smb_app_data`))
  .map((request) => (request.body as { sync_type: string }).sync_type);
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const runJob = (at = later(0)) => composition.requestDueMessageHistory(new AbortController().signal, () => at);
const isSync = (request: FakeMetaRequest) => request.path.endsWith("/smb_app_data");
/** The job covers every business of the shared database: only the entries of this one are counted. */
const ownEntries = (of: Company, containing: string) => logged.filter((entry) => [of.companyId, containing].every((part) => JSON.stringify(entry).includes(part)));

test("after connecting, contacts and history are asked once each without anyone asking", async () => {
  const demo = await company();
  await connect(demo);
  await runJob();
  await runJob(later(30));
  expect(syncs()).toEqual(["smb_app_state_sync", "history"]);
  expect(await row(demo)).toMatchObject({ historyRequestDueAt: null, contactsRequestedAt: expect.any(Date), historyRequestedAt: expect.any(Date) });
});

test("a refused history request is asked again, and stops after 24 hours with one error while the number stays connected", async () => {
  const demo = await company();
  await connect(demo);
  fake.script.override = (request) => isSync(request) && (request.body as { sync_type: string }).sync_type === "history" ? { kind: "status", status: 500 } : null;
  await runJob();
  expect(await row(demo)).toMatchObject({ contactsRequestedAt: expect.any(Date), historyRequestedAt: null });
  fake.script.override = () => null;
  await runJob(later(2));
  expect(syncs()).toEqual(["smb_app_state_sync", "history", "history"]);
  expect((await row(demo)).historyRequestDueAt).toBeNull();

  await connect(demo);
  fake.script.override = (request) => isSync(request) ? { kind: "status", status: 400 } : null;
  await runJob();
  logged.length = 0;
  await runJob(later(25 * 60));
  await runJob(later(26 * 60));
  expect(ownEntries(demo, "REQUEST_EXPIRED")).toHaveLength(1);
  expect(await row(demo)).toMatchObject({ status: "connected", historyRequestDueAt: null, historyRequestedAt: null });
});

test("a history request Meta says was already made counts as done", async () => {
  const demo = await company();
  await connect(demo);
  fake.script.override = (request) => isSync(request) ? { kind: "status", status: 400, body: { error: { code: 2593107 } } } : null;
  logged.length = 0;
  await runJob();
  await runJob(later(30));
  expect(syncs()).toEqual(["smb_app_state_sync", "history"]);
  expect(await row(demo)).toMatchObject({ historyRequestDueAt: null, contactsRequestedAt: expect.any(Date), historyRequestedAt: expect.any(Date) });
  expect(ownEntries(demo, "message_history_request_failed")).toEqual([]);
});

test("saving a connection leaves the mark of a later attempt", async () => {
  const demo = await company();
  const real = globalThis.fetch.bind(globalThis);
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (...args) => {
    if (String(args[0]).includes("subscribed_apps")) await withTenantIsolation(demo.companyId, () => repository.markConnecting({ externalNumberId: "1234", at: later(0) }));
    return real(...args);
  });
  await connect(demo);
  spy.mockRestore();
  expect(await marks(demo)).toMatchObject([{ kind: "connecting", externalNumberId: "1234" }]);
});

test("two workers request the history once", async () => {
  const demo = await company();
  await connect(demo);
  await Promise.all([runJob(later(1)), runJob(later(1))]);
  expect(syncs()).toEqual(["smb_app_state_sync", "history"]);
});

test("a worker restarted after the claim requests the history again", async () => {
  const demo = await company();
  await connect(demo);
  const claimedAt = later(0);
  const { id } = await row(demo);
  expect(await withTenantIsolation(demo.companyId, () => repository.claimHistoryRequest(id as never, claimedAt))).toMatchObject({ success: true, data: { externalNumberId: fake.script.numberId } });
  await runJob(claimedAt);
  expect(syncs()).toEqual([]);
  await runJob(new Date(claimedAt.getTime() + 61_000));
  expect(syncs()).toEqual(["smb_app_state_sync", "history"]);
});

test("connecting leaves no mark when it ends, and disconnecting or changing the number leaves its date", async () => {
  const demo = await company();
  const atFirstCall: unknown[] = [];
  const real = globalThis.fetch.bind(globalThis);
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (...args) => {
    if (String(args[0]).includes("oauth/access_token")) atFirstCall.push(...await marks(demo));
    return real(...args);
  });
  await connect(demo);
  spy.mockRestore();
  expect(atFirstCall).toMatchObject([{ kind: "connecting", externalNumberId: fake.script.numberId }]);
  expect(await marks(demo)).toEqual([]);

  fake.script.override = (request) => request.path.endsWith("subscribed_apps") ? { kind: "status", status: 500 } : null;
  expect((await composition.messagingConnection.connect(input(), demo)).success).toBe(false);
  expect(await marks(demo)).toEqual([]);

  fake.script.override = () => null;
  const first = fake.script.numberId;
  fake.script.numberId = String(randomInt(1_000_000_000, 2_000_000_000));
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  await connect(demo);
  expect(await marks(demo)).toMatchObject([{ kind: "ended", externalNumberId: first, at: expect.any(Date) }]);

  expect(await composition.messagingConnection.disconnect(demo)).toEqual(ok({ disconnected: true }));
  expect(await marks(demo)).toMatchObject([{ kind: "ended", externalNumberId: first }, { kind: "ended", externalNumberId: fake.script.numberId }]);
});

const phoneMessage = (protocol: string, timestamp: number) => ({ version: 1, message: {
  id: `wa-message:v1:${Buffer.from(JSON.stringify(["123@lid", "456@lid", protocol])).toString("base64url")}`,
  accountId: "123@lid", chatId: "456@lid", whatsappMessageId: protocol, direction: "incoming", timestamp, content: { type: "text", text: "hola" },
} });
const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, ...body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } });
const report = (phoneNumber: string) => send("PUT", "/messaging-connection/linked-number", { version: 1, accountId: "123@lid", phoneNumber });
const messageCount = (of: Company) => withTenantIsolation(of.companyId, async () => await prisma.chatMessage.count());

test("an unreported number is held after the connection and accepted before it", async () => {
  const demo = await company();
  await connect(demo);
  signIn(demo, "seller");
  const held = await send("POST", "/messages", phoneMessage("after", Date.now() + 1000));
  expect(held.status).toBe(503);
  expect(await held.json()).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  expect(await messageCount(demo)).toBe(0);
  expect((await send("POST", "/messages", phoneMessage("before", Date.now() - 60 * 60_000))).status).toBe(201);
  expect((await report("+51911000222")).status).toBe(200);
  expect((await send("POST", "/messages", phoneMessage("after", Date.now() + 1000))).status).toBe(201);
  expect(await messageCount(demo)).toBe(2);
});

test("a number connected in another business is reported without its name", async () => {
  const [kira, other] = [await company("Kira Store"), await company("Otra tienda", { feature: false })];
  await connect(kira);
  const answer = async (of: Company, phoneNumber: string) => { signIn(of, "seller"); return await (await report(phoneNumber)).json(); };
  expect(await answer(kira, number())).toEqual({ version: 1, result: "connected_here" });
  expect(await answer(other, number())).toEqual({ version: 1, result: "connected_elsewhere" });
  expect(await answer(other, "+51911000333")).toEqual({ version: 1, result: "free" });
  expect(await withTenantIsolation(other.companyId, async () => await prisma.linkedStoreNumber.findMany())).toMatchObject([{ phoneNumber: "+51911000333" }]);

  // Connected on its own number, the other business reports a phone with Kira's: nothing of that account is held any more.
  const kirasNumber = number();
  fake.script.numberId = String(randomInt(1_000_000_000, 2_000_000_000));
  fake.script.displayPhoneNumber = `519${randomInt(10_000_000, 100_000_000)}`;
  await connect(other);
  const holds = () => withTenantIsolation(other.companyId, () => composition.messagingNumber.holdsPhoneMessage(
    { accountId: "789@lid", sentAt: later(1) }, { companyId: other.companyId, featureOn: true }));
  expect(await holds()).toEqual(ok(true));
  signIn(other, "seller");
  const elsewhere = await send("PUT", "/messaging-connection/linked-number", { version: 1, accountId: "789@lid", phoneNumber: kirasNumber });
  expect(await elsewhere.json()).toEqual({ version: 1, result: "connected_elsewhere" });
  expect(await holds()).toEqual(ok(false));
});

test("the app reads the connected or cut number, and a warehouse keeper reads and reports nothing", async () => {
  const demo = await company();
  signIn(demo, "seller");
  const read = async () => await (await send("GET", "/messaging-connection")).json();
  expect(await read()).toEqual({ version: 1, connection: { status: "none" } });
  await connect(demo);
  expect(await read()).toEqual({ version: 1, connection: { status: "connected", phoneNumber: number() } });
  await composition.cutMessagingConnection({ externalAccountId: fake.script.accountId, cutAt: later(1) });
  expect(await read()).toEqual({ version: 1, connection: { status: "cut", phoneNumber: number() } });
  session.features = [];
  expect(await read()).toEqual({ version: 1, connection: { status: "none" } });
  signIn(demo, "warehouse_keeper");
  expect((await send("GET", "/messaging-connection")).status).toBe(403);
  expect((await report(number())).status).toBe(403);
});

test("a photo is brought with the business's access, which no log has, also when the download fails", async () => {
  const demo = await company();
  await connect(demo);
  fake.script.media.media1 = { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" };
  const photos = await import("@core/src/features/messaging-connection/photo-composition");
  const fetchPhoto = () => withTenantIsolation(demo.companyId, () => photos.fetchPhoto("media1", new AbortController().signal));
  expect(await fetchPhoto()).toEqual(ok({ bytes: new Uint8Array([1, 2, 3]), filename: "photo", declaredContentType: "image/jpeg" }));
  fake.script.override = (request) => request.path.startsWith("/media-download/") ? { kind: "status", status: 500 } : null;
  const failed = await fetchPhoto();
  expect(failed).toMatchObject({ success: false, error: { code: "PROVIDER_UNAVAILABLE" } });
  for (const token of fake.accessTokens) expect(JSON.stringify([failed, logged])).not.toContain(token);
  await composition.messagingConnection.disconnect(demo);
  expect(await fetchPhoto()).toMatchObject({ success: false, error: { code: "CONNECTION_ENDED" } });
});
