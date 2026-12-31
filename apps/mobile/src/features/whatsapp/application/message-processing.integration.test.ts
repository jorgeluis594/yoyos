import { fakeOrders } from "@mobile/features/whatsapp/testing/fake-orders";
import { err, ok } from "@shared/functional";
import { createWhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import { drainInbox } from "@mobile/features/whatsapp/application/drain-inbox";
import { createSyncWorker } from "@mobile/features/whatsapp/application/sync-messages";
import type { MessageApi, Session, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, CoreMessageId, UserId } from "@mobile/features/whatsapp/domain/ids";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { createLocalSql } from "@mobile/features/whatsapp/infrastructure/local-sql";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";
import { createSqliteLinkStore } from "@mobile/features/whatsapp/infrastructure/sqlite-link-store";
import { createSqliteMessageStore } from "@mobile/features/whatsapp/infrastructure/sqlite-message-store";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

const company = "c1" as CompanyId;
const event = (n = 1) => ({
  message: { id: `wa-message:v1:m${n}`, accountId: "1@lid", chatId: "2@lid", whatsappMessageId: `W${n}`, direction: "incoming" as const, text: "hi", timestamp: 1000 },
});

async function setup(respond: MessageApi["register"] = async () => ok({ status: "stored", messageId: "core-1" as CoreMessageId })) {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const sql = createLocalSql(database);
  const links = createSqliteLinkStore(sql, () => "link-1");
  const store = createSqliteMessageStore(sql, () => "11111111-0000-4000-8000-000000000000");
  await links.start(company, "u1" as UserId, new Date(0));
  const sent: string[] = [];
  const api: MessageApi = { register: async (m) => { sent.push(m.id); return respond(m); } };
  let current: Session | null = { companyId: company, userId: "u1" as UserId, generation: 1 };
  let clock = 10_000;
  const deleted: number[] = [];
  let sequence = 0;
  const worker = createSyncWorker({
    store, api, orderLinks: fakeOrders().orders, images: { downloadImage: async () => ok({ uri: "file:///x", mimeType: "image/png", size: 1 }), deleteDownloadedImage: async () => ok(undefined) },
    uploadImage: async () => ok({ id: "00000000-0000-4000-8000-0000000000aa" }), session: () => current, historyAllowed: () => true, whatsAppConnected: () => true, now: () => new Date(clock), random: () => 0.5, schedule: () => () => undefined,
  });
  // One inbox entry drained on its own, like an `inboxChanged` after a live message.
  const receive = (received: { message: unknown }) => {
    const entry = { sequence: ++sequence, kind: "message" as const, message: received.message as never };
    return drainInbox({
      inbox: { readInbox: async () => ok([entry]), deleteInboxEntries: async (sequences) => { deleted.push(...sequences); return ok(undefined); } },
      links, store, resolveIdentities: async () => ok({ resolved: 0, dropped: 0, remaining: 0 }), now: () => new Date(clock), wakeSync: () => undefined,
    });
  };
  const messages = async () => {
    const result = await store.listMessages(company, "2@lid" as never, { before: null, limit: 50 });
    return result.success ? result.data : [];
  };
  return { database, receive, worker, sent, deleted, messages, advance: (ms: number) => { clock += ms; }, setSession: (s: Session | null) => { current = s; } };
}

test("a redelivered message after a restart is stored once and sent once", async () => {
  const ctx = await setup();
  await ctx.receive(event());
  await ctx.receive(event());
  await ctx.worker.runOnce();
  await ctx.worker.runOnce();
  expect(await ctx.messages()).toHaveLength(1);
  expect(ctx.sent).toHaveLength(1);
  expect(ctx.deleted).toHaveLength(2);
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "synced", coreMessageId: "core-1" });
  ctx.database.close();
});

test("a message received offline is synced once the API recovers", async () => {
  let online = false;
  const ctx = await setup(async () => online ? ok({ status: "stored", messageId: "core-1" as CoreMessageId }) : err<TransportError>({ code: "NETWORK_ERROR", message: "offline" }));
  await ctx.receive(event());
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(ctx.deleted).toHaveLength(1);
  const [offline] = await ctx.messages();
  expect(offline?.sync).toMatchObject({ state: "pending", attempts: 1 });
  online = true;
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  ctx.advance(60_000);
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  ctx.database.close();
});

test("a message rejected by core is not retried", async () => {
  const ctx = await setup(async () => err<TransportError>({ code: "API_ERROR", message: "bad", http: { status: 400, body: {} } }));
  await ctx.receive(event());
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 1, historySynced: 0, historyStopped: false } });
  ctx.advance(10 * 60_000);
  await ctx.worker.runOnce();
  expect(ctx.sent).toHaveLength(1);
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "rejected", code: "INVALID_INPUT" });
  ctx.database.close();
});

test("a sign-out during sync leaves the message pending for the next session", async () => {
  let ctx: Awaited<ReturnType<typeof setup>> | undefined;
  ctx = await setup(async () => { ctx?.setSession(null); return err<TransportError>({ code: "OPERATION_CANCELLED", message: "Session changed" }); });
  await ctx.receive(event());
  await ctx.worker.runOnce();
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "pending", attempts: 0 });
  ctx.setSession({ companyId: company, userId: "u1" as UserId, generation: 2 });
  expect(await ctx.worker.runOnce()).toMatchObject({ success: true });
  expect(ctx.sent).toHaveLength(2);
  ctx.database.close();
});

// End to end through the composed runtime: real SQLite, real stores and the real message API over a fake transport.
const accountId = "1@lid";
const stored = { status: "stored", messageId: "00000000-0000-4000-8000-000000000001", eventId: "00000000-0000-4000-8000-000000000002", receivedAt: "2026-10-10T00:00:00.000Z" };
const serverError = () => err<TransportError>({ code: "API_ERROR", message: "boom", http: { status: 500, body: {} } });
const offline = () => err<TransportError>({ code: "NETWORK_ERROR", message: "offline" });
const deliveryId = (c: string) => c; // a label only: inbox entries carry no delivery id
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function nativeMessage(n: number, extra: Record<string, unknown> = {}) {
  const identity = Buffer.from(JSON.stringify([accountId, "2@lid", `W${n}`])).toString("base64url");
  return { id: `wa-message:v1:${identity}`, accountId, chatId: "2@lid", whatsappMessageId: `W${n}`, direction: "incoming", timestamp: 1000, ...extra };
}

type Handler = (payload: unknown) => void;

function fakeGateway(download: () => Awaited<ReturnType<WhatsAppGateway["downloadImage"]>> = () => ok({ uri: "file:///x", mimeType: "image/png", size: 1 })) {
  const listeners = new Map<string, Set<Handler>>();
  const deleted: number[] = [];
  let queue: { sequence: number; kind: "message"; message: unknown }[] = [];
  let sequence = 0;
  const gateway = {
    initialize: async () => ok(undefined), connect: async () => { emit("connectionChanged", { state: "connected", accountId }); return ok(undefined); }, disconnect: async () => ok(undefined), logout: async () => ok(undefined),
    readInbox: async (limit: number) => ok(queue.slice(0, limit)),
    deleteInboxEntries: async (sequences: number[]) => { deleted.push(...sequences); queue = queue.filter((entry) => !sequences.includes(entry.sequence)); return ok(undefined); },
    completeMessages: async () => ok([]),
    downloadImage: async () => download(), deleteDownloadedImage: async () => ok(undefined),
    addListener: (name: string, listener: Handler) => {
      const set = listeners.get(name) ?? new Set<Handler>();
      set.add(listener);
      listeners.set(name, set);
      return { remove: () => { set.delete(listener); } };
    },
  } as unknown as WhatsAppGateway;
  const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));
  /** A live message lands in the fake inbox and native announces it. */
  const push = (message: unknown) => { queue.push({ sequence: ++sequence, kind: "message", message }); emit("inboxChanged", {}); };
  return { gateway, deleted, push, emit };
}

async function runtimeSetup(responses: (() => Awaited<ReturnType<MessageApi["register"]>> | Promise<Awaited<ReturnType<MessageApi["register"]>>>)[] | null = null,
  options: { download?: Parameters<typeof fakeGateway>[0]; handler?: (path: string) => Result<unknown, TransportError> | undefined } = {}) {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const fake = fakeGateway(options.download);
  let clock = 10_000;
  let linkIds = 0;
  const timers: { ms: number; run: () => void }[] = [];
  const request = jest.fn(async (path: string, _init?: RequestInit) => {
    const handled = options.handler?.(path);
    if (handled) return handled;
    const next = responses?.shift();
    return next ? next() : ok(stored);
  });
  const create = () => {
    const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders,
      database, gateway: fake.gateway, generation: () => 1, newId: () => `link-${++linkIds}`, now: () => new Date(clock), random: () => 0.5,
      schedule: (ms, run) => { timers.push({ ms, run }); return () => undefined; },
      onForeground: () => undefined,
      request: request as never,
    });
    runtime.setIdentity({ companyId: "c1", userId: "u1" });
    return runtime;
  };
  const runtime = create();
  const receive = (message: unknown, _label?: string) => fake.push(message);
  const messages = async (rt = runtime) => {
    const result = await rt.store.listMessages(company, "2@lid" as never, { before: null, limit: 50 });
    return result.success ? result.data : [];
  };
  // Starts a link and its reception for the main runtime, so the gateway has a message consumer.
  const link = async () => {
    await runtime.links.start(company, "u1" as UserId, new Date(0));
    await runtime.reception.start();
    // Reception start drains once; messages pushed meanwhile ask for another run through `schedule`, which the tests fire.
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (const timer of timers.splice(0)) timer.run();
  };
  return { database, runtime, create, link, fake, request, timers, receive, messages, advance: (ms: number) => { clock += ms; } };
}

test("an image with an empty caption is drained, rejected as invalid input and never registered", async () => {
  const ctx = await runtimeSetup(null, { handler: (path) => path === "/api/images" ? uploadedImage : undefined });
  await ctx.link();
  const image = { reference: { messageId: "m", downloadReference: "wa-image:v1:abc" }, mimeType: "image/png", size: 10 };
  ctx.fake.push(nativeMessage(1, { text: "", image }));
  await settle();
  expect(ctx.fake.deleted).toEqual([1]);
  expect(ctx.request.mock.calls.map(([path]) => path)).not.toContain("/api/messages");
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "rejected", code: "INVALID_INPUT" });
  const pending = await ctx.runtime.store.nextPending(company, new Date(10 * 60_000 + 10_000), 20, "new", true);
  expect(pending).toEqual({ success: true, data: [] });
  ctx.database.close();
});

test("a text over 64 KiB is stored, deleted and rejected without a request", async () => {
  const ctx = await runtimeSetup();
  await ctx.link();
  ctx.receive(nativeMessage(1, { text: "a".repeat(65537) }), deliveryId("a"));
  await settle();
  expect(ctx.fake.deleted).toHaveLength(1);
  expect(ctx.request).not.toHaveBeenCalled();
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "rejected", code: "INVALID_INPUT" });
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  ctx.database.close();
});

test("two messages received together right after linking are both stored with the account claimed", async () => {
  const ctx = await runtimeSetup();
  expect(await ctx.runtime.linkAccount()).toMatchObject({ success: true });
  ctx.receive(nativeMessage(1, { text: "one" }), deliveryId("a"));
  ctx.receive(nativeMessage(2, { text: "two" }), deliveryId("b"));
  await settle();
  // The second entry arrived during the first drain: the lifecycle yields through `schedule` before the next one.
  for (const timer of ctx.timers.splice(0)) timer.run();
  await settle();
  expect(ctx.fake.deleted.sort()).toEqual([1, 2]);
  expect(await ctx.messages()).toHaveLength(2);
  expect(await ctx.runtime.links.active()).toMatchObject({ success: true, data: { accountId } });
  expect(ctx.runtime.reception.status().lastError).toBeNull();
  ctx.database.close();
});

test("a retry survives a restart: a new worker schedules the remaining time and then syncs", async () => {
  const ctx = await runtimeSetup([serverError]);
  await ctx.link();
  ctx.runtime.setIdentity(null);
  ctx.receive(nativeMessage(1, { text: "hi" }), deliveryId("a"));
  await settle();
  ctx.runtime.setIdentity({ companyId: "c1", userId: "u1" });
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  ctx.advance(500);

  const restarted = ctx.create();
  ctx.timers.length = 0;
  restarted.sync.wake();
  await settle();
  expect(ctx.timers).toHaveLength(1);
  expect(ctx.timers[0]?.ms).toBe(1500);

  ctx.advance(1500);
  ctx.timers[0]?.run();
  await settle();
  expect((await ctx.messages(restarted))[0]?.sync).toMatchObject({ state: "synced" });
  ctx.database.close();
});

test("without network only one request is made per run and the timer keeps the backoff", async () => {
  const ctx = await runtimeSetup(Array.from({ length: 5 }, () => offline));
  await ctx.link();
  ctx.runtime.setIdentity(null);
  for (const n of [1, 2, 3]) ctx.receive(nativeMessage(n, { text: `m${n}` }), deliveryId(String(n)));
  await settle();
  ctx.runtime.setIdentity({ companyId: "c1", userId: "u1" });
  ctx.timers.length = 0;
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(ctx.request).toHaveBeenCalledTimes(1);
  expect(ctx.timers.at(-1)?.ms).toBe(2000);
  ctx.database.close();
});

test("the change notification fires on save and on sync, and not on duplicates or retries", async () => {
  const ctx = await runtimeSetup([serverError]);
  await ctx.link();
  ctx.runtime.setIdentity(null);
  const changed = jest.fn();
  ctx.runtime.changes.subscribe(changed);

  ctx.receive(nativeMessage(1, { text: "hi" }), deliveryId("a"));
  await settle();
  expect(changed).toHaveBeenCalledTimes(1);

  ctx.receive(nativeMessage(1, { text: "hi" }), deliveryId("b"));
  await settle();
  expect(changed).toHaveBeenCalledTimes(1);
  expect(ctx.fake.deleted).toHaveLength(2);

  ctx.runtime.setIdentity({ companyId: "c1", userId: "u1" });
  await ctx.runtime.sync.runOnce();
  expect(changed).toHaveBeenCalledTimes(1);

  ctx.advance(60_000);
  await ctx.runtime.sync.runOnce();
  expect(changed).toHaveBeenCalledTimes(2);
  ctx.database.close();
});

const coreImageId = "00000000-0000-4000-8000-0000000000aa";
const uploadedImage = ok({ id: coreImageId, url: "https://cdn.example/a.png" });
const imageEvent = (n = 1) => nativeMessage(n, { image: { reference: { messageId: "m", downloadReference: "wa-image:v1:abc" }, mimeType: "image/png", size: 10 } });
const paths = (ctx: Awaited<ReturnType<typeof runtimeSetup>>) => ctx.request.mock.calls.map(([path]) => path);

async function receiveImageOffline(ctx: Awaited<ReturnType<typeof runtimeSetup>>) {
  await ctx.link();
  ctx.runtime.setIdentity(null);
  ctx.receive(imageEvent(), deliveryId("a"));
  await settle();
  ctx.runtime.setIdentity({ companyId: "c1", userId: "u1" });
}

beforeEach(() => {
  global.fetch = jest.fn(async () => ({ blob: async () => new Blob(["bytes"]) })) as unknown as typeof fetch;
});

test("a received image is downloaded, uploaded and registered with its imageId", async () => {
  const ctx = await runtimeSetup(null, { handler: (path) => path === "/api/images" ? uploadedImage : undefined });
  await receiveImageOffline(ctx);
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(paths(ctx)).toEqual(["/api/images", "/api/messages"]);
  expect(JSON.parse(String(ctx.request.mock.calls[1]?.[1]?.body)).message.content).toEqual({ type: "image", imageId: coreImageId });
  expect((await ctx.messages())[0]).toMatchObject({ coreImageId, sync: { state: "synced" } });
  ctx.database.close();
});

test("an image uploaded before a restart is registered without uploading again", async () => {
  let registrations = 0;
  const ctx = await runtimeSetup(null, { handler: (path) => path === "/api/images" ? uploadedImage : path === "/api/messages" && registrations++ === 0 ? offline() : undefined });
  await receiveImageOffline(ctx);
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  const restarted = ctx.create();
  ctx.advance(60_000);
  expect(await restarted.sync.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(paths(ctx)).toEqual(["/api/images", "/api/messages", "/api/messages"]);
  ctx.database.close();
});

test("a 404 on registration uploads the image again and then syncs", async () => {
  let registrations = 0;
  const notFound = () => err<TransportError>({ code: "API_ERROR", message: "missing", http: { status: 404, body: {} } });
  const ctx = await runtimeSetup(null, { handler: (path) => path === "/api/images" ? uploadedImage : path === "/api/messages" && registrations++ === 0 ? notFound() : undefined });
  await receiveImageOffline(ctx);
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  expect((await ctx.messages())[0]?.coreImageId).toBeNull();
  ctx.advance(60_000);
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(paths(ctx)).toEqual(["/api/images", "/api/messages", "/api/images", "/api/messages"]);
  ctx.database.close();
});

test("a photo left pending while the app was closed goes up as soon as WhatsApp connects", async () => {
  const ctx = await runtimeSetup(null, { handler: (path) => path === "/api/images" ? uploadedImage : undefined });
  await receiveImageOffline(ctx);
  ctx.fake.emit("connectionChanged", { state: "disconnected" });
  await ctx.runtime.sync.runOnce();
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "pending", attempts: 0 });

  ctx.fake.emit("connectionChanged", { state: "connected", accountId });
  await settle();
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "synced" });
  ctx.database.close();
});

test("an expired WhatsApp image is rejected and never registered", async () => {
  const ctx = await runtimeSetup(null, { download: () => err({ code: "IMAGE_UNAVAILABLE", message: "expired" }) });
  await receiveImageOffline(ctx);
  expect(await ctx.runtime.sync.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 1, historySynced: 0, historyStopped: false } });
  expect(ctx.request).not.toHaveBeenCalled();
  expect((await ctx.messages())[0]?.sync).toMatchObject({ state: "rejected", code: "IMAGE_UNAVAILABLE" });
  ctx.database.close();
});
