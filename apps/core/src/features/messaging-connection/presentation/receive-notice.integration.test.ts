import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import type { messagingConnection as MessagingConnection } from "@core/src/features/messaging-connection/composition";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("These tests require administrative test credentials");

const stored = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock("@core/src/shared/images/infrastructure/r2-image-storage", () => ({
  r2ImageStorageFromEnvironment: () => ({
    upload: async ({ bytes }: { bytes: Uint8Array }) => { const key = `images/${crypto.randomUUID()}.jpg`; stored.set(key, bytes); return { success: true, data: { key } }; },
    getUrl: async (key: string) => ({ success: true, data: `https://images.test/${key}` }),
    delete: async (key: string) => { stored.delete(key); return { success: true, data: undefined }; },
  }),
}));

let fake: FakeMeta;
let messagingConnection: typeof MessagingConnection;
let server: Server;
let address: string;
let published: { name: string; payload: Record<string, unknown> }[] = [];
let publishFails = 0;
let bus: typeof import("@core/src/composition/event-bus");
const admin = new pg.Client({ connectionString: adminUrl });
const companies: CompanyId[] = [];

beforeAll(async () => {
  await admin.connect();
  fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  vi.stubEnv("META_APP_ID", fakeMetaCredentials.appId);
  vi.stubEnv("META_APP_SECRET", fakeMetaCredentials.appSecret);
  vi.stubEnv("META_SIGNUP_CONFIGURATION_ID", fakeMetaCredentials.configurationId);
  vi.stubEnv("CHAT_PHOTO_WAIT_SECONDS", "2");
  ({ messagingConnection } = await import("@core/src/features/messaging-connection/composition"));
  const { app } = await import("@core/src/app");
  bus = await import("@core/src/composition/event-bus");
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
  published = [];
  publishFails = 0;
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.messagingConnection.deleteMany();
    await prisma.messagingNumberMark.deleteMany();
    await prisma.chatMessage.deleteMany({ where: { companyId } });
    await prisma.chat.deleteMany({ where: { companyId } });
    await prisma.contact.deleteMany({ where: { companyId } });
    await prisma.image.deleteMany({ where: { companyId } });
    await admin.query(`DELETE FROM "BusinessFeature" WHERE "companyId" = $1`, [companyId]);
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

/** The publications of the web process, kept here instead of reaching the queue. */
const capturePublications = () => vi.spyOn(bus.applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => {
  if (publishFails > 0) { publishFails -= 1; return err({ code: "EVENT_BUS_UNAVAILABLE", message: "Down" }); }
  published.push({ name, payload: payload as Record<string, unknown> });
  return ok(undefined);
});
const read = () => published.filter((event) => event.name === "message_created");

const newNumber = () => ({ numberId: String(randomInt(1_000_000_000, 2_000_000_000)), accountId: String(randomInt(1_000_000_000, 2_000_000_000)), phone: `519${randomInt(10_000_000, 100_000_000)}` });
type StoreNumber = ReturnType<typeof newNumber>;

async function newCompany() {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Tienda Demo", country: "PE" } }); });
  await admin.query(`INSERT INTO "BusinessFeature" ("companyId", "feature") VALUES ($1, 'official_whatsapp')`, [companyId]);
  return companyId;
}
async function connect(companyId: CompanyId, number: StoreNumber) {
  Object.assign(fake.script, { numberId: number.numberId, accountId: number.accountId, displayPhoneNumber: number.phone });
  return messagingConnection.connect({ code: "code", externalAccountId: number.accountId, externalNumberId: number.numberId }, { companyId, userId: randomUUID() as UserId });
}
async function connectedCompany(number = newNumber()) {
  const companyId = await newCompany();
  expect((await connect(companyId, number)).success).toBe(true);
  return { companyId, number };
}
const connectedSince = (companyId: CompanyId, secondsAgo: number) =>
  admin.query(`UPDATE "MessagingConnection" SET "connectedAt" = now() - make_interval(secs => $2) WHERE "companyId" = $1`, [companyId, secondsAgo]);
const disconnect = async (companyId: CompanyId) => expect((await messagingConnection.disconnect({ companyId, userId: randomUUID() as UserId })).success).toBe(true);

const buyer = "PE.13491208655302741918";
const secondsFromNow = (offset: number) => Math.floor(Date.now() / 1000) + offset;
const text = (id: string, body: string, at = secondsFromNow(0)) => ({ from: "51988111222", from_user_id: buyer, id, timestamp: String(at), type: "text", text: { body } });
const sign = (body: string, secret: string = fakeMetaCredentials.appSecret) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const notice = (number: StoreNumber, value: object, field = "messages") => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: number.accountId,
  changes: [{ field, value: { messaging_product: "whatsapp", metadata: { display_phone_number: number.phone, phone_number_id: number.numberId }, ...value } }] }] });
const incoming = (number: StoreNumber, ...messages: object[]) => notice(number, { contacts: [{ user_id: buyer, wa_id: "51988111222", profile: { name: "Carla" } }], messages });
const history = (number: StoreNumber, ...messages: object[]) => notice(number, { history: [{ metadata: { phase: 0, chunk_order: 1, progress: 100 },
  threads: [{ id: "51988111222", context: { user_id: buyer, wa_id: "51988111222" }, messages }] }] }, "history");
const send = async (body: string, signature = sign(body)) =>
  (await fetch(address, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature }, body })).status;
const cut = (number: StoreNumber, at: number) => JSON.stringify({ object: "whatsapp_business_account",
  entry: [{ id: number.accountId, time: at, changes: [{ field: "account_update", value: { event: "ACCOUNT_DELETED" } }] }] });
const texts = (companyId: CompanyId) => withTenantIsolation(companyId, async () =>
  (await prisma.chatMessage.findMany({ orderBy: [{ sentAt: "asc" }, { id: "asc" }] })).map((message) => message.text));

test("each business receives only the messages of its number", async () => {
  capturePublications();
  const kira = await connectedCompany();
  const other = await connectedCompany();
  expect(await send(incoming(kira.number, text("w1", "quiero el polo")))).toBe(200);
  expect(await send(incoming(other.number, text("w2", "una gorra")))).toBe(200);
  expect(await send(incoming(kira.number, text("w3", "no entra")), sign("another", "secret"))).toBe(403);
  expect([await texts(kira.companyId), await texts(other.companyId)]).toEqual([["quiero el polo"], ["una gorra"]]);
});

test("an echo of the business's phone is stored as sent by the seller, without an uploader", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  const echo = { from: number.phone, to: "51988111222", to_user_id: buyer, id: "e1", timestamp: String(secondsFromNow(0)), type: "text", text: { body: "¿en qué talla?" } };
  expect(await send(notice(number, { contacts: [{ user_id: buyer, wa_id: "51988111222" }], message_echoes: [echo] }, "smb_message_echoes"))).toBe(200);
  const messages = await withTenantIsolation(companyId, async () => await prisma.chatMessage.findMany());
  expect(messages).toMatchObject([{ text: "¿en qué talla?", direction: "outgoing", source: "seller", uploadedByUserId: null }]);
});

test("a message repeated three times is stored and published once", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  const body = incoming(number, text("w1", "quiero el polo"));
  expect([await send(body), await send(body), await send(body)]).toEqual([200, 200, 200]);
  expect(await texts(companyId)).toEqual(["quiero el polo"]);
  expect(read()).toHaveLength(1);
});

test("a video, a reaction, a document and a group message store nothing and answer 200", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  const other = (type: string) => ({ from_user_id: buyer, id: `wamid.${type}`, timestamp: String(secondsFromNow(0)), type });
  expect(await send(incoming(number, other("video"), other("reaction"), other("document"), { ...text("w-group", "hola"), group_id: "g1" }))).toBe(200);
  expect(await texts(companyId)).toEqual([]);
  expect(published).toEqual([]);
});

test("a text sent before a cut is stored and one sent after is not", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  await connectedSince(companyId, 3600);
  expect(await send(cut(number, secondsFromNow(-60)))).toBe(200);
  expect(await send(incoming(number, text("w1", "antes", secondsFromNow(-120)), text("w2", "después", secondsFromNow(-30))))).toBe(200);
  expect(await texts(companyId)).toEqual(["antes"]);
});

test("a late message of a business that disconnected does not enter the next one", async () => {
  capturePublications();
  const number = newNumber();
  const first = await connectedCompany(number);
  await connectedSince(first.companyId, 3600);
  const whileFirst = secondsFromNow(-60);
  await disconnect(first.companyId);
  expect(await send(incoming(number, text("w0", "sin dueño", secondsFromNow(2))))).toBe(200);
  const second = await connectedCompany(number);
  expect(await send(incoming(number, text("w1", "de la anterior", whileFirst)))).toBe(200);
  expect(await send(history(number, text("w2", "historial de la anterior", whileFirst)))).toBe(200);
  expect([await texts(first.companyId), await texts(second.companyId)]).toEqual([[], []]);
});

test("a notice while the number is being connected answers 503 and its repetition is stored", async () => {
  capturePublications();
  const number = newNumber();
  const companyId = await newCompany();
  await admin.query(`INSERT INTO "MessagingNumberMark" (id, "companyId", "externalNumberId", kind, at) VALUES ($1, $2, $3, 'connecting', now())`,
    [randomUUID(), companyId, number.numberId]);
  const body = incoming(number, text("w1", "quiero el polo"));
  expect(await send(body)).toBe(503);
  expect((await connect(companyId, number)).success).toBe(true);
  expect(await send(body)).toBe(200);
  expect(await texts(companyId)).toEqual(["quiero el polo"]);
  expect(read()).toHaveLength(1);
});

test("a failed connection stops asking for repetitions", async () => {
  capturePublications();
  const number = newNumber();
  const companyId = await newCompany();
  fake.script.override = (request) => request.path.endsWith("/subscribed_apps") ? { kind: "status", status: 400 } : null;
  expect((await connect(companyId, number)).success).toBe(false);
  expect(await send(incoming(number, text("w1", "quiero el polo")))).toBe(200);
  expect(await texts(companyId)).toEqual([]);
});

test("a store failure answers 503 and the repeated delivery completes it", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  const body = incoming(number, text("w1", "quiero el polo"));
  publishFails = 1;
  expect(await send(body)).toBe(503);
  expect(await send(body)).toBe(200);
  expect(await texts(companyId)).toEqual(["quiero el polo"]);
  expect(read()).toHaveLength(1);
});

test("a history notice ends the request", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  const at = (minutesAgo: number) => secondsFromNow(-minutesAgo * 60);
  expect(await send(history(number, text("h1", "hace 40 minutos", at(40)), text("h2", "hace 2 horas", at(120))))).toBe(200);
  expect(await send(notice(number, { state_sync: [] }, "smb_app_state_sync"))).toBe(200);
  // Without the accepted history only the hour before connecting enters, and none of it is read.
  expect(await texts(companyId)).toEqual(["hace 40 minutos"]);
  expect(published).toEqual([]);
  const row = await withTenantIsolation(companyId, async () => await prisma.messagingConnection.findUniqueOrThrow({ where: { companyId } }));
  expect(row).toMatchObject({ historyRequestedAt: expect.any(Date), contactsRequestedAt: expect.any(Date), historyRequestDueAt: null });
});

test("with the history accepted, 29 days enter and 31 do not", async () => {
  capturePublications();
  const companyId = await newCompany();
  await admin.query(`INSERT INTO "BusinessFeature" ("companyId", "feature") VALUES ($1, 'whatsapp_history')`, [companyId]);
  const number = newNumber();
  expect((await connect(companyId, number)).success).toBe(true);
  const daysAgo = (days: number) => secondsFromNow(-days * 24 * 3600);
  expect(await send(history(number, text("h1", "29 días", daysAgo(29)), text("h2", "31 días", daysAgo(31))))).toBe(200);
  expect(await texts(companyId)).toEqual(["29 días"]);
  expect(published).toEqual([]);
});

test("the audios of the buyer and the seller are stored with their files, once, and nobody reads them", async () => {
  capturePublications();
  const { companyId, number } = await connectedCompany();
  const other = await connectedCompany();
  const bytes = Buffer.from("OggS voice note");
  fake.script.media["audio-1"] = { bytes, mimeType: "audio/ogg; codecs=opus" };
  fake.script.media["audio-2"] = { bytes, mimeType: "audio/ogg; codecs=opus" };
  const audio = (id: string, mediaId: string, sender: object) => ({ ...sender, id, timestamp: String(secondsFromNow(0)), type: "audio", audio: { id: mediaId, mime_type: "audio/ogg; codecs=opus", sha256: "abc", voice: true } });
  const fromBuyer = incoming(number, audio("a1", "audio-1", { from: "51988111222", from_user_id: buyer }), text("w1", "quiero el polo"));
  const fromSeller = notice(number, { contacts: [{ user_id: buyer, wa_id: "51988111222" }], message_echoes: [audio("a2", "audio-2", { from: number.phone, to: "51988111222", to_user_id: buyer })] }, "smb_message_echoes");
  expect([await send(fromBuyer), await send(fromBuyer), await send(fromSeller)]).toEqual([200, 200, 200]);
  const messages = () => withTenantIsolation(companyId, async () => await prisma.chatMessage.findMany({ orderBy: { audioMediaId: { sort: "asc", nulls: "last" } } }));
  expect((await messages()).map(({ type, direction }) => [type, direction])).toEqual([["audio", "incoming"], ["audio", "outgoing"], ["text", "incoming"]]);

  const due = () => published.filter((event) => event.name === "message_audio_due").map((event) => event.payload);
  const handler = bus.workerEventBus().handlers.find(({ name }) => name === "message_audio_due")!;
  const bring = (payload: object) => (handler.handler as (...args: unknown[]) => Promise<{ success: boolean }>)(payload, { eventId: randomUUID(), occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });
  // A failed download leaves the message and is worth retrying.
  fake.script.override = (request) => request.path.endsWith("/audio-1") ? { kind: "status", status: 500 } : null;
  expect(await bring(due()[0]!)).toMatchObject({ success: false, error: { retryable: true } });
  expect((await messages())[0]).toMatchObject({ audioMediaId: "audio-1", audioKey: null });
  fake.script.override = () => null;
  const before = stored.size;
  for (const payload of due()) expect(await bring(payload)).toEqual(ok(undefined));
  const [first, second, written] = await messages();
  expect([first, second].map((message) => Buffer.from(stored.get(message!.audioKey!)!))).toEqual([bytes, bytes]);
  expect(stored.size).toBe(before + 2);

  expect(read().map((event) => event.payload.messageId)).toEqual([written!.id]);
  const { chatRepository } = await import("@core/src/features/chats/infrastructure/chat-repository");
  const { findOrderSourceMessage } = await import("@core/src/features/chats/infrastructure/order-source-message-repository");
  await withTenantIsolation(companyId, async () => {
    const recent = await chatRepository.findRecentChatMessages({ chatId: written!.chatId, anchor: new Date(Date.now() + 60_000), messageId: randomUUID(), limit: 10, windowHours: 1 });
    expect(recent).toMatchObject({ success: true, data: [{ id: written!.id }] });
    expect(await chatRepository.findLastMessageTime(written!.chatId, "outgoing", [])).toEqual(ok(null));
    expect(await chatRepository.hasOutgoingMessageBetween(written!.chatId, new Date(0), new Date(Date.now() + 60_000))).toEqual(ok(false));
    expect(await findOrderSourceMessage(first!.id)).toEqual(ok(null));
  });
  expect(await withTenantIsolation(other.companyId, async () => await prisma.chatMessage.count())).toBe(0);
});

test("the worker brings the photo of a notice and releases what waits for one that does not arrive", async () => {
  const { bootstrapEventHandlers } = await import("@core/src/composition/event-handlers");
  const previous = (globalThis as { __yoyosEvents?: unknown }).__yoyosEvents;
  const { provider, handlers } = bus.workerEventBus();
  await provider.start();
  // Only the two handlers of chats: the text stays unread by orders, which this test does not look at.
  const registered = await bootstrapEventHandlers(provider, handlers.filter(({ name }) => name === "message_photo_due" || name === "held_messages_due"))();
  try {
    expect(registered.success).toBe(true);
    const { companyId, number } = await connectedCompany();
    fake.script.media["media-1"] = { bytes: await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer(), mimeType: "image/jpeg" };
    const photo = (id: string, mediaId: string) => ({ from_user_id: buyer, id, timestamp: String(secondsFromNow(0)), type: "image", image: { id: mediaId } });
    const messages = () => withTenantIsolation(companyId, async () => await prisma.chatMessage.findMany({ orderBy: { receivedAt: "asc" } }));

    expect(await send(incoming(number, photo("p1", "media-1"), text("w1", "2 de estas")))).toBe(200);
    await vi.waitFor(async () => expect((await messages()).map((message) => [message.imageId !== null, message.eventDispatchedAt !== null])).toEqual([[true, true], [false, true]]), { timeout: 20_000, interval: 200 });

    // A photo that keeps failing: the text behind it goes out when its wait ends.
    fake.script.override = (request) => request.path.endsWith("/media-2") ? { kind: "status", status: 500 } : null;
    expect(await send(incoming(number, photo("p2", "media-2"), text("w2", "en M")))).toBe(200);
    expect((await messages()).at(-1)!.eventDispatchedAt).toBeNull();
    await vi.waitFor(async () => expect((await messages()).at(-1)!.eventDispatchedAt).not.toBeNull(), { timeout: 20_000, interval: 200 });
  } finally {
    if (registered.success) await registered.data();
    await provider.stop();
    (globalThis as { __yoyosEvents?: unknown }).__yoyosEvents = previous;
  }
}, 60_000);
