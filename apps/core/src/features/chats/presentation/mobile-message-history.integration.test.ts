import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createEventBusRuntime } from "@core/src/composition/event-bus";
import { whatsappHistoryFeature } from "@core/src/features/business-features/composition";
import { hasOutgoingMessageBetween } from "@core/src/features/chats/composition";
import { registerMobileMessage } from "@core/src/features/chats/register-mobile-message";
import { mobileMessageParser, mobileMessageRoutes } from "@core/src/features/chats/presentation/mobile-message-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const events = globalThis as typeof globalThis & { __yoyosEvents?: ReturnType<typeof createEventBusRuntime> };
const runtime = createEventBusRuntime();
const jobs = new pg.Pool({ connectionString: process.env.DATABASE_URL });
beforeAll(async () => { events.__yoyosEvents = runtime; await runtime.provider.start(); });
afterAll(async () => { await runtime.provider.stop(); delete events.__yoyosEvents; await jobs.end(); });

const nativeId = (protocol: string) => `wa-message:v1:${Buffer.from(JSON.stringify(["123@lid", "456@lid", protocol])).toString("base64url")}`;
const dated = Date.parse("2026-12-05T15:00:00.000Z");
const text = "quiero el polo negro en M";

type Sent = Partial<{ history: true; timestamp: number | undefined; direction: "incoming" | "outgoing"; text: string; sentFromApp: { userId: string }; contact: object }>;

/** A company with its own server; `access` is what the authentication middleware read for the next request. */
async function fixture() {
  const companyId = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "WhatsApp history", country: "PE" } }));
  const access = { features: [whatsappHistoryFeature] as string[], sessionId: "session-1" };
  const app = express();
  app.use((_request, response, next) => {
    response.locals.auth = { status: "ready", permissions: permissionsOf("admin"), company: { id: companyId }, user: { id: "test-user" }, ...access };
    next();
  });
  app.use("/api/messages", mobileMessageParser, mobileMessageRoutes(registerMobileMessage));
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const post = async (protocol: string, { text: body = text, ...over }: Sent = {}) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/messages`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1, message: { id: nativeId(protocol), accountId: "123@lid", chatId: "456@lid", whatsappMessageId: protocol,
        direction: "incoming", timestamp: dated, content: { type: "text", text: body }, ...over } }) });
    return { status: response.status, body: await response.json() as { messageId: string; receivedAt: string; status: string; code?: string } };
  };
  const rows = () => withTenantIsolation(companyId, async () => await prisma.chatMessage.findMany({ where: { companyId }, orderBy: { whatsappMessageId: "asc" } }));
  const queued = async () => Number((await jobs.query("SELECT count(*) AS count FROM pgboss.job WHERE data->>'name' = 'message_created' AND data->'payload'->>'companyId' = $1", [companyId])).rows[0].count);
  const chat = () => withTenantIsolation(companyId, async () => await prisma.chat.findFirstOrThrow({ where: { companyId } }));
  return { companyId, access, post, rows, queued, chat, async cleanup() {
    await new Promise((resolve) => server.close(resolve));
    await jobs.query("DELETE FROM pgboss.job WHERE data->>'name' = 'message_created' AND data->'payload'->>'companyId' = $1", [companyId]);
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  } };
}

test("history with the feature off answers 403 and stores nothing, and the next new message is registered", async () => {
  const f = await fixture();
  try {
    f.access.features = [];
    expect(await f.post("old", { history: true })).toMatchObject({ status: 403, body: { code: "FEATURE_OFF" } });
    expect(await f.rows()).toEqual([]);
    expect(await withTenantIsolation(f.companyId, async () => await prisma.contact.count({ where: { companyId: f.companyId } }))).toBe(0);
    expect((await f.post("new")).status).toBe(201);
    expect(await f.queued()).toBe(1);
  } finally { await f.cleanup(); }
});

test("history with the feature on is stored and queues no event", async () => {
  const f = await fixture();
  try {
    expect((await f.post("old", { history: true })).status).toBe(201);
    expect((await f.post("old", { history: true })).status).toBe(200);
    expect(await f.rows()).toMatchObject([{ fromHistory: true, eventDispatchedAt: null, text }]);
    expect(await f.queued()).toBe(0);
  } finally { await f.cleanup(); }
});

test("history that arrives as new is published once, and history after new changes nothing", async () => {
  const f = await fixture();
  try {
    const first = await f.post("later", { history: true });
    const second = await f.post("later");
    expect(second).toMatchObject({ status: 200, body: { status: "duplicate", messageId: first.body.messageId } });
    expect((await f.post("later")).status).toBe(200);
    expect(await f.queued()).toBe(1);
    const reverse = await f.post("reverse");
    expect(await f.post("reverse", { history: true })).toMatchObject({ status: 200, body: { messageId: reverse.body.messageId } });
    expect(await f.rows()).toMatchObject([{ fromHistory: false }, { fromHistory: false }]);
    expect(await f.queued()).toBe(2);
  } finally { await f.cleanup(); }
});

test("history without a timestamp or with sentFromApp answers 400", async () => {
  const f = await fixture();
  try {
    expect(await f.post("undated", { history: true, timestamp: undefined })).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
    expect(await f.post("sent", { history: true, direction: "outgoing", sentFromApp: { userId: "test-user" } })).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
    expect(await f.rows()).toEqual([]);
  } finally { await f.cleanup(); }
});

test("simultaneous history and new registrations leave one new message and one event", async () => {
  const f = await fixture();
  try {
    await f.post("warmup");
    for (let index = 0; index < 8; index += 1) {
      const sends = [() => f.post(`both-${index}`, { history: true }), () => f.post(`both-${index}`)];
      const answers = await Promise.all((index % 2 ? sends.reverse() : sends).map((send) => send()));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 201]);
      expect(await f.queued()).toBe(index + 2);
    }
    expect((await f.rows()).map((row) => row.fromHistory)).toEqual(Array.from({ length: 9 }, () => false));
  } finally { await f.cleanup(); }
});

test("becoming new takes the reception time and the session of the new delivery", async () => {
  const f = await fixture();
  try {
    const first = await f.post("moved", { history: true });
    f.access.sessionId = "session-2";
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await f.post("moved");
    expect(Date.parse(second.body.receivedAt)).toBeGreaterThan(Date.parse(first.body.receivedAt));
    expect(await f.rows()).toMatchObject([{ id: first.body.messageId, registeredBySessionId: "session-2", receivedAt: new Date(second.body.receivedAt), sentAt: new Date(dated) }]);
  } finally { await f.cleanup(); }
});

test("another company with the same WhatsApp message id keeps its history", async () => {
  const [first, second] = [await fixture(), await fixture()];
  try {
    await first.post("shared", { history: true });
    await second.post("shared", { history: true });
    await second.post("shared");
    expect(await first.rows()).toMatchObject([{ fromHistory: true }]);
    expect(await second.rows()).toMatchObject([{ fromHistory: false }]);
    expect([await first.queued(), await second.queued()]).toEqual([0, 1]);
  } finally { await first.cleanup(); await second.cleanup(); }
});

test("an unmarked message with an old date is published, as today", async () => {
  const f = await fixture();
  try {
    expect((await f.post("old", { timestamp: Date.parse("2025-01-01T00:00:00.000Z") })).status).toBe(201);
    expect(await f.rows()).toMatchObject([{ fromHistory: false }]);
    expect(await f.queued()).toBe(1);
  } finally { await f.cleanup(); }
});

test("a history message lowers the first incoming time of the chat to its send date", async () => {
  const f = await fixture();
  try {
    await f.post("new", { timestamp: Date.parse("2026-12-26T15:00:00.000Z") });
    await f.post("old", { history: true, timestamp: Date.parse("2026-12-10T15:00:00.000Z") });
    expect((await f.chat()).firstIncomingAt).toEqual(new Date("2026-12-10T15:00:00.000Z"));
  } finally { await f.cleanup(); }
});

test("a history reply does not count as the seller having written", async () => {
  const f = await fixture();
  try {
    const before = new Date(Date.now() - 60_000);
    await f.post("reply", { history: true, direction: "outgoing", text: "¿En qué talla?" });
    const written = () => withTenantIsolation(f.companyId, async () => await hasOutgoingMessageBetween((await f.chat()).id, before, new Date(Date.now() + 60_000)));
    expect(await written()).toEqual({ success: true, data: false });
    await f.post("reply", { direction: "outgoing", text: "¿En qué talla?" });
    expect(await written()).toEqual({ success: true, data: true });
  } finally { await f.cleanup(); }
});

test("registering, refusing and turning history into new logs no text, phone number or name", async () => {
  const f = await fixture();
  const spies = (["debug", "info", "warn", "error"] as const).map((level) => vi.spyOn(log, level));
  const contact = { phone: "+51988111222", username: "carla.rios" };
  try {
    await f.post("logged", { history: true, contact });
    await f.post("logged", { contact });
    f.access.features = [];
    await f.post("refused", { history: true, contact });
    const logged = spies.flatMap((spy) => spy.mock.calls as unknown[][]);
    const eventOf = (name: string) => logged.map(([entry]) => entry as Record<string, unknown>).find((entry) => entry.event === name);
    expect(Object.keys(eventOf("history_message_refused")!).sort()).toEqual(["companyId", "errorCode", "event", "userId"]);
    expect(Object.keys(eventOf("history_message_became_new")!).sort()).toEqual(["companyId", "event", "messageId"]);
    expect(JSON.stringify(logged)).not.toMatch(/polo negro|988111222|carla\.rios|123@lid|456@lid/);
  } finally { spies.forEach((spy) => spy.mockRestore()); await f.cleanup(); }
});
