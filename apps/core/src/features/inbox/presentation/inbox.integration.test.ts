import { readFile } from "node:fs/promises";
import { randomInt, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { salesTimeZone } from "@shared/orders-date";
import { app } from "@core/src/app";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { applyConfiguredMessageStatus } from "@core/src/features/automatic-replies/composition";
import { findLastBuyerMessage } from "@core/src/features/chats/composition";
import { registerProviderMessages } from "@core/src/features/chats";
import { parseExternalUserId, type ProviderMessage, type ProviderPerson } from "@core/src/features/chats/domain/provider-message";
import type { ContactUsername } from "@core/src/features/contacts";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { ConversationResponse, ListChatsResponse } from "@core/src/features/inbox/presentation/schemas";
import { messageMonth } from "@core/src/features/messaging-connection/domain/message-count";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("These tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Inbox server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const fixtures: { companyId: string; userIds: string[] }[] = [];

let published: string[] = [];
beforeEach(() => {
  published = [];
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name) => { published.push(name); return ok(undefined); });
});

afterAll(async () => {
  for (const { companyId, userIds } of fixtures) {
    await withTenantIsolation(companyId, async () => {
      await prisma.buyerReply.deleteMany();
      await prisma.providerMessageCount.deleteMany();
      await prisma.messagingConnection.deleteMany();
      await prisma.unshownMessage.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await prisma.customer.deleteMany();
    });
    for (const id of userIds) await systemPrisma.user.delete({ where: { id } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await admin.end();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function signedIn(companyId: string, role: "admin" | "seller" | "warehouse_keeper") {
  const email = `inbox-${randomUUID()}@example.test`;
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Ana", email, password: "test-password-123" }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: role } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password: "test-password-123" }) });
  return { userId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function business() {
  const companyId = randomUUID();
  const storePhone = `+519${randomInt(10_000_000, 100_000_000)}` as PhoneNumber;
  const externalNumberId = String(randomInt(1_000_000_000, 2_000_000_000));
  const run = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  await run(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    await prisma.messagingConnection.create({ data: { id: randomUUID(), phoneNumber: storePhone, externalAccountId: externalNumberId, externalNumberId,
      status: "connected", access: new Uint8Array([1]), connectedAt: new Date() } });
  });
  const ana = await signedIn(companyId, "seller");
  const fixture = { companyId, userIds: [ana.userId] };
  fixtures.push(fixture);

  const call = (path: string, cookie = ana.cookie, body?: unknown) => fetch(`${base}/api/inbox${path}`,
    { method: body === undefined ? "GET" : "POST", headers: { ...json, cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const list = async (input: Partial<{ limit: number; search: string | null; filter: "all" | "unread"; keep: string | null }> = {}) => {
    const response = await call("/chats/list", ana.cookie, { limit: 30, search: null, filter: "all", keep: null, ...input });
    expect(response.status).toBe(200);
    return await response.json() as ListChatsResponse;
  };
  const open = async (chatId: string, before?: string) => {
    const response = await call(`/chats/${chatId}${before ? `?before=${encodeURIComponent(before)}` : ""}`);
    expect(response.status).toBe(200);
    return await response.json() as ConversationResponse;
  };
  const read = async (chatId: string, upTo: string) => expect((await call(`/chats/${chatId}/read`, ana.cookie, { upTo })).status).toBe(204);

  const person = (name: string, phone = `+519${randomInt(10_000_000, 100_000_000)}`): ProviderPerson =>
    ({ externalUserId: parseExternalUserId(`${name}-${randomUUID()}`)!, phone: phone as PhoneNumber, username: name as ContactUsername });
  const deliver = async (from: ProviderPerson, messages: readonly ProviderMessage[]) => {
    const registered = await run(() => registerProviderMessages({ storePhone, person: from, history: false, messages }));
    expect(registered.success).toBe(true);
    return run(async () => (await prisma.chat.findFirstOrThrow({ where: { contact: { externalUserId: from.externalUserId } } })).id);
  };
  const chat = (chatId: string) => run(() => prisma.chat.findFirstOrThrow({ where: { id: chatId } }));
  const reply = (chatId: string, data: Readonly<{ text: string; state: "saved" | "sent" | "in_doubt" | "not_sent"; externalMessageId?: string; sendStartedAt?: Date }>) =>
    run(async () => {
      const id = randomUUID();
      const message = await prisma.chatMessage.findFirstOrThrow({ where: { chatId, direction: "incoming" }, orderBy: { receivedAt: "desc" } });
      const taken = await prisma.buyerReply.count({ where: { messageId: message.id } });
      // A message is answered by one reply; any other reply belongs to an order taking of the chat.
      const takingId = taken ? (await prisma.orderTaking.findFirst({ where: { chatId } }) ?? await prisma.orderTaking.create({ data: {
        id: randomUUID(), chatId, contactId: (await chat(chatId)).contactId, handoverMessageId: message.id, handedOverAt: new Date(), finishedAt: new Date(), data: {} } })).id : null;
      const content = { language: "es", changes: [], unavailable: [], stillMissing: [], question: null, complete: null };
      await admin.query(`INSERT INTO "BuyerReply" ("companyId", "messageId", "takingId", purpose, id, "chatId", content, text, "writtenBy", state, reason, "sendStartedAt", "sentAt", "settledAt", "externalMessageId")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'fixed', $9::"BuyerReplyState", $10::"BuyerReplyReason", $11, $12, $13, $14)`, [companyId, takingId ? null : message.id, takingId,
        takingId ? "data" : null, id, chatId, content, data.text, data.state,
        data.state === "not_sent" ? "refused" : null, data.sendStartedAt ?? null, data.state === "sent" ? new Date() : null,
        data.state === "saved" ? null : new Date(), data.externalMessageId ?? null]);
      return id;
    });
  return { companyId, storePhone, externalNumberId, ana, fixture, run, call, list, open, read, person, deliver, chat, reply };
}

const message = (text: string, id: string = randomUUID(), sentAt = new Date()): ProviderMessage =>
  ({ externalMessageId: id as ProviderMessage["externalMessageId"], direction: "incoming", sentAt, content: { type: "text", text } });
const written = (text: string, id: string = randomUUID(), sentAt = new Date()): ProviderMessage => ({ ...message(text, id, sentAt), direction: "outgoing" });
const unshown = (sentAt = new Date()): ProviderMessage => ({ ...message("", randomUUID(), sentAt), content: { type: "unshown", kind: "audio" } });
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

test("lists chats by last activity with unread counts, only of the company", async () => {
  const shop = await business();
  const other = await business();
  const rosa = shop.person("rosa");
  const luis = shop.person("luis");
  const rosaChat = await shop.deliver(rosa, [message("hola")]);
  await pause();
  const luisChat = await shop.deliver(luis, [message("buenas")]);
  await pause();
  await other.deliver(other.person("otra"), [message("no se ve")]);

  expect((await shop.list()).chats.map((chat) => [chat.id, chat.unread])).toEqual([[luisChat, 1], [rosaChat, 1]]);

  await shop.deliver(rosa, [message("ya hice el Yape"), message("¿llegó?", randomUUID(), new Date(Date.now() + 1))]);
  let listed = await shop.list();
  expect(listed).toMatchObject({ unreadChats: 2, hasMore: false, numberState: "connected", freeMessages: null });
  expect(listed.chats[0]).toMatchObject({ id: rosaChat, unread: 3, username: "rosa", last: { from: "buyer", text: "¿llegó?", photo: false, kind: null, state: null }, order: null });

  await pause();
  await shop.deliver(rosa, [written("ya lo veo")]);
  listed = await shop.list();
  expect(listed).toMatchObject({ unreadChats: 1 });
  expect(listed.chats[0]).toMatchObject({ id: rosaChat, unread: 0, last: { from: "store", text: "ya lo veo" } });
});

test("shows the free messages line with the month's count", async () => {
  const shop = await business();
  await shop.run(() => prisma.providerMessageCount.create({ data: { externalNumberId: shop.externalNumberId, month: messageMonth(new Date(), salesTimeZone), sent: 880 } }));
  expect((await shop.list()).freeMessages).toEqual({ kind: "left", left: 120 });
});

test("finds «nunez» and «987 654» and respects the unread filter", async () => {
  const shop = await business();
  const valeria = shop.person("vale", "+51987654321");
  const chatId = await shop.deliver(valeria, [message("hola")]);
  const other = await shop.deliver(shop.person("pedro", "+51911222333"), [message("hola")]);
  await shop.run(async () => {
    const customer = await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), name: "Valeria Núñez" } });
    await prisma.contact.updateMany({ where: { externalUserId: valeria.externalUserId }, data: { customerId: customer.id } });
  });
  const ids = async (input: Parameters<typeof shop.list>[0]) => (await shop.list(input)).chats.map((chat) => chat.id);

  expect(await ids({ search: "nunez" })).toEqual([chatId]);
  expect(await ids({ search: "987 654" })).toEqual([chatId]);
  expect(await ids({ search: "+51 987 654 321" })).toEqual([chatId]);
  expect(await ids({ search: "nadie" })).toEqual([]);

  await shop.read(chatId, (await shop.open(chatId)).readUpTo!);
  expect(await ids({ filter: "unread" })).toEqual([other]);
  expect(await ids({ filter: "unread", keep: chatId })).toEqual([other, chatId]);
  expect(await ids({ filter: "unread", search: "nunez" })).toEqual([]);
  expect((await shop.list({ search: "nunez" })).unreadChats).toBe(1);
});

test("reads one page over the sources without repeating or skipping at the limit", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const start = Date.now() - 3_600_000;
  const chatId = await shop.deliver(rosa, Array.from({ length: 40 }, (_, index) => message(`m${index}`, randomUUID(), new Date(start + index * 1000))));
  await shop.deliver(rosa, Array.from({ length: 10 }, (_, index) => unshown(new Date(start + index * 1000))));
  await shop.reply(chatId, { text: "respuesta", state: "sent", externalMessageId: randomUUID() });
  await shop.reply(chatId, { text: "sin enviar", state: "not_sent" });
  await shop.reply(chatId, { text: "solo guardada", state: "saved" });

  const newest = await shop.open(chatId);
  const older = await shop.open(chatId, newest.nextCursor!);

  expect(newest.items).toHaveLength(30);
  expect(older.items).toHaveLength(22);
  expect(older.nextCursor).toBeNull();
  const all = [...older.items, ...newest.items];
  expect(new Set(all.map((item) => item.id)).size).toBe(52);
  expect(all.map((item) => item.at)).toEqual(all.map((item) => item.at).toSorted());
  expect(newest.items.slice(-2)).toMatchObject([{ from: "yoyos", text: "respuesta", status: { kind: "sent" } }, { from: "yoyos", status: { kind: "not_sent", reason: "refused" } }]);
  expect(older).not.toHaveProperty("answer");
});

test("a message that arrives while the chat is marked read stays unread", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const chatId = await shop.deliver(rosa, [message("uno")]);
  const opened = await shop.open(chatId);
  await pause();
  await shop.deliver(rosa, [message("dos")]);

  await shop.read(chatId, opened.readUpTo!);

  expect((await shop.chat(chatId)).unreadCount).toBe(1);
});

test("a message delivered late leaves the opened chat with nothing unread, also outside the newest thirty", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const now = Date.now();
  const chatId = await shop.deliver(rosa, Array.from({ length: 31 }, (_, index) => message(`m${index}`, randomUUID(), new Date(now - 60_000 + index))));
  await pause();
  await shop.deliver(rosa, [message("tarde", randomUUID(), new Date(now - 3_600_000))]);
  const opened = await shop.open(chatId);
  expect(opened.items.map((item) => "text" in item && item.text)).not.toContain("tarde");

  await shop.read(chatId, opened.readUpTo!);

  expect((await shop.chat(chatId)).unreadCount).toBe(0);
});

test("a read mark in the future does not hide the next message", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const chatId = await shop.deliver(rosa, [message("uno")]);
  await shop.read(chatId, new Date(Date.now() + 86_400_000).toISOString());
  await pause();
  await shop.deliver(rosa, [message("dos")]);
  await shop.read(chatId, new Date(0).toISOString());

  expect((await shop.chat(chatId)).unreadCount).toBe(1);
});

test("a reply of Yoyos and its copy, also one that arrives before its id is saved, leave the chat unread and show once", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const chatId = await shop.deliver(rosa, [message("¿precio?")]);
  await shop.reply(chatId, { text: "S/ 40", state: "sent", externalMessageId: "wamid.own" });
  await shop.reply(chatId, { text: "Te paso el link", state: "saved", sendStartedAt: new Date() });

  await shop.deliver(rosa, [written("S/ 40", "wamid.own"), written("Te paso el link")]);

  expect((await shop.chat(chatId)).unreadCount).toBe(1);
  expect((await shop.open(chatId)).items.map((item) => [item.from, "text" in item ? item.text : null])).toEqual([["buyer", "¿precio?"], ["yoyos", "S/ 40"]]);
  expect((await shop.list()).chats[0]).toMatchObject({ unread: 1, last: { from: "yoyos", text: "S/ 40" } });
  // Both are still published, and the seller's rules ignore them as before.
  expect(published.filter((name) => name === "message_created")).toHaveLength(3);
});

test("a store message after an unshown one in the same delivery leaves the chat read", async () => {
  const shop = await business();
  const rosaChat = await shop.deliver(shop.person("rosa"), [unshown(), written("ya lo veo")]);
  const luisChat = await shop.deliver(shop.person("luis"), [unshown(), written("ya lo veo"), message("gracias")]);

  expect((await shop.chat(rosaChat)).unreadCount).toBe(0);
  expect((await shop.chat(luisChat)).unreadCount).toBe(1);
});

test("a reply the provider reports later as not delivered raises its chat in the list", async () => {
  const shop = await business();
  const chatId = await shop.deliver(shop.person("rosa"), [message("hola")]);
  const replyId = await shop.reply(chatId, { text: "Hola", state: "sent", externalMessageId: "wamid.failed", sendStartedAt: new Date() });
  await pause();
  await shop.deliver(shop.person("luis"), [message("buenas")]);
  await pause();
  const fail = () => shop.run(() => withinTransaction(() => applyConfiguredMessageStatus(
    { externalNumberId: shop.externalNumberId, externalMessageId: "wamid.failed", reference: replyId, at: new Date(), kind: "failed", failure: "other", providerErrorCode: "131026" },
    async () => ok("refused"))));

  expect(await fail()).toEqual(ok("applied"));

  const [first] = (await shop.list()).chats;
  expect(first).toMatchObject({ id: chatId, unread: 1, last: { from: "yoyos", state: "not_sent" } });
  const newest = (await shop.open(chatId)).items.at(-1)!;
  const raised = (await shop.chat(chatId)).lastActivityAt!;
  expect(raised.toISOString()).toBe(newest.at);
  await pause();
  expect(await fail()).toEqual(ok("ignored"));
  expect((await shop.chat(chatId)).lastActivityAt).toEqual(raised);
});

test("a settled reply raises its chat in the list", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const chatId = await shop.deliver(rosa, [message("hola")]);
  await pause();
  await shop.deliver(shop.person("luis"), [message("buenas")]);
  const replyId = await shop.reply(chatId, { text: "Hola", state: "in_doubt", sendStartedAt: new Date() });
  await pause();

  const applied = await shop.run(() => withinTransaction(() => applyConfiguredMessageStatus(
    { externalNumberId: shop.externalNumberId, externalMessageId: "wamid.late", reference: replyId, at: new Date(), kind: "sent" },
    async () => ok("refused"))));

  expect(applied).toEqual(ok("applied"));
  expect((await shop.list()).chats[0]).toMatchObject({ id: chatId, unread: 1, last: { from: "yoyos", text: "Hola" } });
});

test("an unshown message renews the 24 hours and never reaches the order reader", async () => {
  const shop = await business();
  const carmen = shop.person("carmen");
  const textAt = new Date(Date.now() - 30 * 3_600_000);
  const chatId = await shop.deliver(carmen, [message("hola", randomUUID(), textAt)]);
  expect((await shop.open(chatId)).answer).toEqual({ kind: "window_closed" });
  published = [];
  const audioAt = new Date();

  const audio = unshown(audioAt);
  await shop.deliver(carmen, [audio]);
  await shop.deliver(carmen, [audio]);

  const opened = await shop.open(chatId);
  expect(opened.answer).toEqual({ kind: "open", until: new Date(audioAt.getTime() + 86_400_000).toISOString() });
  expect(opened.items.map((item) => item.from)).toEqual(["buyer", "buyer_unshown"]);
  expect(published).not.toContain("message_created");
  expect((await shop.chat(chatId)).unreadCount).toBe(2);
  expect(await shop.run(() => findLastBuyerMessage(chatId))).toMatchObject({ success: true, data: { at: audioAt } });
  expect((await shop.list()).chats[0]!.last).toMatchObject({ from: "buyer_unshown", kind: "audio" });
});

test("a warehouse keeper and another company cannot read", async () => {
  const shop = await business();
  const other = await business();
  const chatId = await shop.deliver(shop.person("rosa"), [message("hola")]);
  const keeper = await signedIn(shop.companyId, "warehouse_keeper");
  shop.fixture.userIds.push(keeper.userId);

  expect((await shop.call("/chats/list", keeper.cookie, { limit: 30, search: null, filter: "all", keep: null })).status).toBe(403);
  expect((await shop.call(`/chats/${chatId}`, keeper.cookie)).status).toBe(403);
  expect((await shop.call(`/chats/${chatId}/read`, keeper.cookie, { upTo: new Date().toISOString() })).status).toBe(403);
  const foreign = await other.call(`/chats/${chatId}`);
  expect([foreign.status, await foreign.json()]).toEqual([404, { code: "CHAT_NOT_FOUND", error: "Chat not found" }]);
  expect((await other.call(`/chats/${chatId}/read`, other.ana.cookie, { upTo: new Date().toISOString() })).status).toBe(404);
  expect((await other.list()).chats).toEqual([]);
  expect((await shop.chat(chatId)).unreadCount).toBe(1);
});

test("the second fill counts what an earlier version stored, and can be repeated", async () => {
  const shop = await business();
  const rosa = shop.person("rosa");
  const chatId = await shop.deliver(rosa, [message("uno")]);
  await shop.reply(chatId, { text: "S/ 40", state: "sent", externalMessageId: "wamid.fill" });
  await shop.deliver(rosa, [written("S/ 40", "wamid.fill")]);
  // As the earlier version leaves them: nothing of the chat moved and the copy is not marked.
  await admin.query(`UPDATE "Chat" SET "lastActivityAt" = NULL, "unreadCount" = 0, "readAt" = now() - interval '1 day' WHERE id = $1`, [chatId]);
  await admin.query(`UPDATE "ChatMessage" SET "copyOfReply" = false WHERE "chatId" = $1`, [chatId]);
  const fill = (await readFile("scripts/inbox-second-fill.sql", "utf8"));

  await admin.query(fill);
  await admin.query(fill);

  const chat = await shop.chat(chatId);
  expect(chat).toMatchObject({ unreadCount: 1 });
  expect(chat.lastActivityAt).not.toBeNull();
  expect(await shop.run(() => prisma.chatMessage.count({ where: { chatId, copyOfReply: true } }))).toBe(1);
});
