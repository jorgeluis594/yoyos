import { err, ok } from "@shared/functional";
import type { InboxEntry, SendOutcome, WhatsAppEvents } from "@mobile/modules/whatsapp/types";
import { createWhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, NativeMessageId, UserId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";
import { createSqliteMessageStore } from "@mobile/features/whatsapp/infrastructure/sqlite-message-store";
import { createLocalSql } from "@mobile/features/whatsapp/infrastructure/local-sql";

const company = "c1" as CompanyId;
const chat = "2@lid" as WhatsAppChatId;
const otherChat = "3@lid" as WhatsAppChatId;
const at = (time: string) => new Date(`2026-12-23T${time}:00Z`);
const accepted: SendOutcome = { kind: "accepted", timestamp: null };
const offline: SendOutcome = { kind: "not_sent" };

type Database = ReturnType<typeof openTestDatabase>;
type Sent = Readonly<{ chatId: string; whatsappMessageId: string; text: string }>;

/** A native client that records what it was asked to send and answers with the next of `outcomes`, or waits for `answer`. */
function fakeNative() {
  const sent: Sent[] = [];
  const outcomes: SendOutcome[] = [];
  const waiting: ((outcome: SendOutcome) => void)[] = [];
  const listeners: { [name: string]: (payload: never) => void } = {};
  let inbox: InboxEntry[] = [];
  let identities = 0;
  let supported = true;
  const gateway: WhatsAppGateway = {
    initialize: async () => ok(undefined), connect: async () => ok(undefined), disconnect: async () => ok(undefined), logout: async () => ok(undefined),
    readInbox: async () => ok(inbox),
    deleteInboxEntries: async () => { inbox = []; return ok(undefined); },
    completeMessages: async () => ok([]),
    downloadImage: async () => err({ code: "IMAGE_UNAVAILABLE", message: "x" }), deleteDownloadedImage: async () => ok(undefined),
    addListener: (name, listener) => { listeners[name] = listener as (payload: never) => void; return { remove: () => undefined }; },
    supportsSending: () => supported,
    newOutgoingMessage: async (input) => {
      identities += 1;
      const whatsappMessageId = `3EB0${String(identities).padStart(18, "0")}`;
      // The real id encodes the three parts, and core's contract checks them.
      const id = `wa-message:v1:${Buffer.from(JSON.stringify([input.accountId, input.chatId, whatsappMessageId])).toString("base64url")}`;
      return ok({ id, whatsappMessageId });
    },
    sendText: async (input) => {
      sent.push({ chatId: input.chatId, whatsappMessageId: input.whatsappMessageId, text: input.text });
      const next = outcomes.shift();
      return ok(next ?? await new Promise<SendOutcome>((resolve) => { waiting.push(resolve); }));
    },
  };
  return {
    gateway, sent,
    willAnswer: (...next: SendOutcome[]) => { outcomes.push(...next); },
    answer: (outcome: SendOutcome) => { waiting.shift()?.(outcome); },
    unsupported: () => { supported = false; },
    emit: <E extends keyof WhatsAppEvents>(name: E, payload: WhatsAppEvents[E]) => { (listeners[name] as (value: unknown) => void)(payload); },
    delivered: (chatId: string, ...ids: string[]) => {
      inbox = [{ sequence: 1, kind: "messageDelivery", accountId: "1@lid", chatId, whatsappMessageIds: ids }];
      (listeners.inboxChanged as (payload: unknown) => void)({});
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function runtimeOver(database: Database, native: ReturnType<typeof fakeNative>, clock: { now: Date }) {
  const requests: unknown[] = [];
  const foreground: (() => void)[] = [];
  let ids = 0;
  const runtime = createWhatsAppRuntime({
    database, gateway: native.gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => clock.now, random: () => 0.5,
    schedule: () => () => undefined, onForeground: (run) => { foreground.push(run); },
    request: async (_path, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return ok({ status: "stored", messageId: "00000000-0000-4000-8000-000000000001", eventId: "00000000-0000-4000-8000-000000000002", receivedAt: "2026-12-23T00:00:00.000Z" });
    },
  });
  runtime.setIdentity({ companyId: company, userId: "u1" });
  return { runtime, requests, foreground };
}

/** A runtime of the company that linked the phone, with a buyer's message in each of the two chats. */
async function setup(options: { link?: CompanyId | null } = {}) {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const native = fakeNative();
  const clock = { now: at("10:00") };
  const context = runtimeOver(database, native, clock);
  const link = await context.runtime.links.start(company, "u1" as UserId, at("08:00"));
  if (!link.success) throw new Error("not linked");
  const incoming = (chatId: WhatsAppChatId, n: number) => ({
    id: `wa-message:v1:in${n}` as NativeMessageId, accountId: "1@lid" as never, chatId, whatsappMessageId: `IN${n}` as never,
    direction: "incoming" as const, sentAt: at("09:00"), content: { type: "text" as const, text: "hola" },
  });
  // Written through a store of its own, already synced, so only what the test sends can reach core.
  await createSqliteMessageStore(createLocalSql(database)).saveInboxBatch(
    { messages: [incoming(chat, 1), incoming(otherChat, 2)], unresolved: [], mappings: [], profiles: [], deliveries: [] },
    new Map([["1@lid" as never, { kind: "linked", link: link.data, claim: true }]]), at("09:00"),
  );
  await database.execAsync("UPDATE whatsapp_messages SET sync_state = 'synced', core_message_id = id");
  if (options.link === null || options.link !== undefined) {
    await context.runtime.links.end(link.data.id, at("09:30"));
    if (options.link) await context.runtime.links.start(options.link, "u2" as UserId, at("09:31"));
  }
  const rows = () => database.getAllAsync<{ id: string; chat_id: string; send_state: string | null; sent_at: number; arrival_seq: number; sent_by_user_id: string | null }>(
    "SELECT id, chat_id, send_state, sent_at, arrival_seq, sent_by_user_id FROM whatsapp_messages WHERE direction = 'outgoing' ORDER BY arrival_seq", []);
  const states = async () => (await rows()).map((row) => row.send_state);
  return { ...context, database, native, clock, rows, states };
}

async function send(context: Awaited<ReturnType<typeof setup>>, text = "gracias", chatId = chat) {
  const result = await context.runtime.sendText({ chatId, text });
  await settle();
  if (!result.success) throw new Error(result.error.code);
  return result.data.messageId;
}

test("a text is stored trimmed with its sender and ends as sent", async () => {
  const context = await setup();
  context.native.willAnswer(accepted);
  await send(context, "  gracias  ");
  expect(context.native.sent).toEqual([{ chatId: chat, whatsappMessageId: "3EB0000000000000000001", text: "gracias" }]);
  expect(await context.rows()).toMatchObject([{ send_state: "sent", sent_by_user_id: "u1", sent_at: at("10:00").getTime() }]);
  expect(context.requests).toMatchObject([{ message: { direction: "outgoing" } }]);
});

test("an empty or too long text and an unknown chat are refused before anything is stored", async () => {
  const context = await setup();
  const code = async (chatId: WhatsAppChatId, text: string) => {
    const result = await context.runtime.sendText({ chatId, text });
    return result.success ? null : result.error.code;
  };
  expect(await code(chat, "  \n ")).toBe("EMPTY_TEXT");
  expect(await code(chat, "a".repeat(4001))).toBe("TEXT_TOO_LONG");
  expect(await code("9@lid" as WhatsAppChatId, "hola")).toBe("CHAT_NOT_FOUND");
  expect(context.native.sent).toEqual([]);
  expect(await context.rows()).toEqual([]);
});

test("a message sent without connection is not_connected, and a retry sends it once with the same identity", async () => {
  const context = await setup();
  context.native.willAnswer(offline, accepted);
  const id = await send(context);
  expect(await context.states()).toEqual(["not_connected"]);
  expect((await context.runtime.retryMessage({ messageId: id })).success).toBe(true);
  await settle();
  expect(await context.states()).toEqual(["sent"]);
  expect(context.native.sent.map((item) => item.whatsappMessageId)).toEqual(["3EB0000000000000000001", "3EB0000000000000000001"]);
  expect(await context.runtime.retryMessage({ messageId: id })).toMatchObject({ success: false, error: { code: "ALREADY_SENDING" } });
});

test("a sending row left by a closed app becomes in doubt, and a retry without connection keeps it so", async () => {
  const context = await setup();
  const id = await send(context); // never answered
  expect(await context.states()).toEqual(["sending"]);
  const native = fakeNative();
  const reopened = runtimeOver(context.database, native, context.clock);
  await settle();
  expect(await context.states()).toEqual(["in_doubt"]);
  native.willAnswer(offline);
  await reopened.runtime.retryMessage({ messageId: id });
  await settle();
  expect(await context.states()).toEqual(["in_doubt"]);
});

test("returning to the foreground leaves alone what this process is sending", async () => {
  const context = await setup();
  await send(context);
  context.foreground.forEach((run) => run());
  await settle();
  expect(await context.states()).toEqual(["sending"]);
  context.native.answer(accepted);
  await settle();
  expect(await context.states()).toEqual(["sent"]);
});

test("a retried message moves to the end of its chat and its chat to the top, with WhatsApp's time", async () => {
  const context = await setup();
  context.native.willAnswer(offline, accepted);
  const failed = await send(context);
  context.clock.now = at("11:00");
  await send(context, "otra", otherChat);
  context.clock.now = at("18:00");
  context.native.willAnswer({ kind: "accepted", timestamp: at("18:01").getTime() });
  await context.runtime.retryMessage({ messageId: failed });
  await settle();
  const listed = await context.runtime.store.listMessages(company, chat, { before: null, limit: 10 });
  expect(listed.success && listed.data[0]).toMatchObject({ id: failed, sentAt: at("18:01"), send: { kind: "sent" } });
  expect(await context.runtime.store.listConversations(company)).toMatchObject({ data: [{ chatId: chat }, { chatId: otherChat }] });
});

test("a slow phone clock does not place a message above what the buyer already wrote", async () => {
  const context = await setup();
  context.clock.now = at("08:00");
  context.native.willAnswer(offline);
  await send(context);
  expect(await context.rows()).toMatchObject([{ sent_at: at("09:00").getTime(), arrival_seq: 3 }]);
});

test("two retries of the same message start one attempt", async () => {
  const context = await setup();
  context.native.willAnswer(offline);
  const id = await send(context);
  const both = await Promise.all([context.runtime.retryMessage({ messageId: id }), context.runtime.retryMessage({ messageId: id })]);
  await settle();
  expect(both.map((result) => result.success ? "ok" : result.error.code)).toEqual(["ok", "ALREADY_SENDING"]);
  expect(context.native.sent).toHaveLength(2);
});

test("messages leave in order and one failure does not stop the next", async () => {
  const context = await setup();
  await send(context, "uno");
  await send(context, "dos");
  expect(context.native.sent.map((item) => item.text)).toEqual(["uno"]);
  context.native.answer(offline);
  await settle();
  expect(context.native.sent.map((item) => item.text)).toEqual(["uno", "dos"]);
  context.native.answer(accepted);
  await settle();
  expect(await context.states()).toEqual(["not_connected", "sent"]);
});

test("sending and failed messages are neither synced nor counted as unsynced", async () => {
  const context = await setup();
  context.native.willAnswer(offline, { kind: "refused", code: 1 }, { kind: "unconfirmed" });
  for (const text of ["uno", "dos", "tres", "cuatro"]) await send(context, text);
  expect(await context.states()).toEqual(["not_connected", "refused", "in_doubt", "sending"]);
  context.runtime.sync.wake();
  await settle();
  expect(context.requests).toEqual([]);
  expect(await context.runtime.store.nextRetryAt(company)).toEqual(ok(null));
  const conversations = await context.runtime.store.listConversations(company);
  expect(conversations.success && conversations.data.find((item) => item.chatId === chat)).toMatchObject({ unsynced: 0, lastMessage: { send: { kind: "sending" } } });
});

test("nothing is sent when the row cannot be stored", async () => {
  const context = await setup();
  await context.database.execAsync("CREATE TRIGGER full BEFORE INSERT ON whatsapp_messages BEGIN SELECT RAISE(ABORT, 'full'); END");
  expect(await context.runtime.sendText({ chatId: chat, text: "hola" })).toMatchObject({ success: false, error: { code: "LOCAL_STORAGE_FAILED" } });
  await settle();
  expect(context.native.sent).toEqual([]);
});

test("a final state that cannot be stored is left to recovery", async () => {
  const context = await setup();
  await send(context);
  await context.database.execAsync("CREATE TRIGGER full BEFORE UPDATE ON whatsapp_messages BEGIN SELECT RAISE(ABORT, 'full'); END");
  context.native.answer(accepted);
  await settle();
  await context.database.execAsync("DROP TRIGGER full");
  context.foreground.forEach((run) => run());
  await settle();
  expect(await context.states()).toEqual(["in_doubt"]);
});

test.each([["another company", "c2" as CompanyId], ["no company", null]])(
  "a phone linked by %s stores and sends nothing, on a new message and on a retry", async (_name, link) => {
    const context = await setup();
    context.native.willAnswer(offline);
    const id = await send(context);
    const active = await context.runtime.links.active();
    if (!active.success || !active.data) throw new Error("not linked");
    await context.runtime.links.end(active.data.id, at("10:30"));
    if (link) await context.runtime.links.start(link, "u2" as UserId, at("10:31"));
    const before = await context.rows();
    const unavailable = { success: false, error: { code: "SENDING_UNAVAILABLE" } };
    expect(await context.runtime.sendText({ chatId: chat, text: "hola" })).toMatchObject(unavailable);
    expect(await context.runtime.retryMessage({ messageId: id })).toMatchObject(unavailable);
    await settle();
    expect(context.native.sent).toHaveLength(1);
    expect(await context.rows()).toEqual(before);
  });

test("a native module that cannot send stores and sends nothing", async () => {
  const context = await setup();
  context.native.unsupported();
  expect(await context.runtime.sendText({ chatId: chat, text: "hola" })).toMatchObject({ success: false, error: { code: "SENDING_UNAVAILABLE" } });
  expect(await context.rows()).toEqual([]);
});

test("a delivery signal during an attempt ends it as sent, whatever its result", async () => {
  const context = await setup();
  await context.runtime.reception.start();
  await send(context);
  context.native.delivered(chat, "3EB0000000000000000001");
  await settle();
  expect(await context.states()).toEqual(["sending"]);
  context.native.answer({ kind: "unconfirmed" });
  await settle();
  expect(await context.states()).toEqual(["sent"]);
  expect(context.requests).toHaveLength(1);
});

test("a late delivery signal settles only a message in doubt", async () => {
  const context = await setup();
  await context.runtime.reception.start();
  context.native.willAnswer({ kind: "unconfirmed" }, offline);
  await send(context, "uno");
  await send(context, "dos");
  context.native.delivered(otherChat, "3EB0000000000000000001");
  await settle();
  expect(await context.states()).toEqual(["in_doubt", "not_connected"]);
  context.native.delivered(chat, "3EB0000000000000000001", "3EB0000000000000000002", "3EB0FFFFFFFFFFFFFFFFFF");
  await settle();
  expect(await context.states()).toEqual(["sent", "not_connected"]);
  expect(context.requests).toHaveLength(1);
});

test("the connected account is known before any message arrives", async () => {
  const context = await setup();
  await context.runtime.reception.start();
  context.native.emit("connectionChanged", { state: "connected", accountId: "1@lid" });
  expect(context.runtime.reception.status().accountId).toBe("1@lid");
  context.native.emit("connectionChanged", { state: "reconnecting" });
  expect(context.runtime.reception.status().accountId).toBeNull();
});

test("the draft of each chat is kept until the identity is cleared", async () => {
  const { runtime } = await setup();
  runtime.drafts.set(chat, "a medias");
  expect([runtime.drafts.get(chat), runtime.drafts.get(otherChat)]).toEqual(["a medias", ""]);
  runtime.setIdentity(null);
  expect(runtime.drafts.get(chat)).toBe("");
});

test("a message waiting behind an accepted one stays after it, also when it then fails", async () => {
  const context = await setup();
  const order = async () => {
    const listed = await context.runtime.store.listMessages(company, chat, { before: null, limit: 10 });
    if (!listed.success) throw new Error(listed.error.code);
    return listed.data.flatMap((message) => message.direction === "outgoing" && message.content.type === "text" ? [message.content.text] : []).reverse();
  };
  const first = await send(context, "uno");
  context.clock.now = new Date(at("10:00").getTime() + 1000);
  await send(context, "dos");
  expect(await order()).toEqual(["uno", "dos"]);
  context.native.answer({ kind: "accepted", timestamp: at("10:00").getTime() + 2000 });
  await settle();
  expect(await order()).toEqual(["uno", "dos"]);
  context.native.answer(offline);
  await settle();
  expect(await order()).toEqual(["uno", "dos"]);
  expect(await context.states()).toEqual(["sent", "not_connected"]);
  expect((await context.rows())[0]?.id).toBe(first);
  const conversations = await context.runtime.store.listConversations(company);
  expect(conversations.success && conversations.data[0]).toMatchObject({ chatId: chat, lastMessage: { preview: "dos", send: { kind: "failed", failure: "not_connected" } } });
});

test("a message of a previous number is not retried and the chat keeps its current one", async () => {
  const context = await setup();
  context.native.willAnswer(offline);
  const id = await send(context);
  const active = await context.runtime.links.active();
  if (!active.success || !active.data) throw new Error("not linked");
  await createSqliteMessageStore(createLocalSql(context.database)).saveInboxBatch(
    {
      messages: [{
        id: "wa-message:v1:other-number" as NativeMessageId, accountId: "9@lid" as never, chatId: chat, whatsappMessageId: "IN9" as never,
        direction: "incoming", sentAt: at("10:05"), content: { type: "text", text: "hola" },
      }],
      unresolved: [], mappings: [], profiles: [], deliveries: [],
    },
    new Map([["9@lid" as never, { kind: "linked", link: active.data, claim: false }]]), at("10:05"),
  );
  const before = await context.rows();
  expect(await context.runtime.retryMessage({ messageId: id })).toMatchObject({ success: false, error: { code: "SENDING_UNAVAILABLE" } });
  await settle();
  expect(context.native.sent).toHaveLength(1);
  expect(await context.rows()).toEqual(before);
});

test("a sending row whose delivery signal came before the app closed is recovered as sent", async () => {
  const context = await setup();
  await context.runtime.reception.start();
  await send(context); // never answered
  context.native.delivered(chat, "3EB0000000000000000001");
  await settle();
  runtimeOver(context.database, fakeNative(), context.clock);
  await settle();
  expect(await context.states()).toEqual(["sent"]);
});
