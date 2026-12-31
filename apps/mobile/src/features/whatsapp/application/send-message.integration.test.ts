import { err, ok } from "@shared/functional";
import type { InboxEntry, SendOutcome, WhatsAppEvents } from "@mobile/modules/whatsapp/types";
import { createWhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, NativeMessageId, UserId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";
import { fakeOrders, orderId, readyLink } from "@mobile/features/whatsapp/testing/fake-orders";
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

function runtimeOver(database: Database, native: ReturnType<typeof fakeNative>, clock: { now: Date }, orders = fakeOrders()) {
  const requests: unknown[] = [];
  const foreground: (() => void)[] = [];
  let ids = 0;
  const runtime = createWhatsAppRuntime({
    database, orders: orders.orders, gateway: native.gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => clock.now, random: () => 0.5,
    schedule: () => () => undefined, onForeground: (run) => { foreground.push(run); },
    request: async (_path, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return ok({ status: "stored", messageId: "00000000-0000-4000-8000-000000000001", eventId: "00000000-0000-4000-8000-000000000002", receivedAt: "2026-12-23T00:00:00.000Z" });
    },
  });
  runtime.setIdentity({ companyId: company, userId: "u1" });
  return { runtime, requests, foreground, orders };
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
  await context.runtime.links.markNumberChecked(link.data.id, at("08:00"));
  const incoming = (chatId: WhatsAppChatId, n: number) => ({
    id: `wa-message:v1:in${n}` as NativeMessageId, accountId: "1@lid" as never, chatId, whatsappMessageId: `IN${n}` as never,
    direction: "incoming" as const, sentAt: at("09:00"), content: { type: "text" as const, text: "hola" }, history: false,
  });
  // Written through a store of its own, already synced, so only what the test sends can reach core.
  await createSqliteMessageStore(createLocalSql(database), () => "11111111-0000-4000-8000-000000000000").saveInboxBatch(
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
  expect((await context.runtime.retryMessage({ messageId: id, reviewed: false })).success).toBe(true);
  await settle();
  expect(await context.states()).toEqual(["sent"]);
  expect(context.native.sent.map((item) => item.whatsappMessageId)).toEqual(["3EB0000000000000000001", "3EB0000000000000000001"]);
  expect(await context.runtime.retryMessage({ messageId: id, reviewed: false })).toMatchObject({ success: false, error: { code: "ALREADY_SENDING" } });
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
  await reopened.runtime.retryMessage({ messageId: id, reviewed: false });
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
  await context.runtime.retryMessage({ messageId: failed, reviewed: false });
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
  const both = await Promise.all([context.runtime.retryMessage({ messageId: id, reviewed: false }), context.runtime.retryMessage({ messageId: id, reviewed: false })]);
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
  expect(await context.runtime.store.nextRetryAt(company, "new", true)).toEqual(ok(null));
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
    expect(await context.runtime.retryMessage({ messageId: id, reviewed: false })).toMatchObject(unavailable);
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
  await createSqliteMessageStore(createLocalSql(context.database), () => "11111111-0000-4000-8000-000000000000").saveInboxBatch(
    {
      messages: [{
        id: "wa-message:v1:other-number" as NativeMessageId, accountId: "9@lid" as never, chatId: chat, whatsappMessageId: "IN9" as never,
        direction: "incoming", sentAt: at("10:05"), content: { type: "text", text: "hola" }, history: false,
      }],
      unresolved: [], mappings: [], profiles: [], deliveries: [],
    },
    new Map([["9@lid" as never, { kind: "linked", link: active.data, claim: false }]]), at("10:05"),
  );
  const before = await context.rows();
  expect(await context.runtime.retryMessage({ messageId: id, reviewed: false })).toMatchObject({ success: false, error: { code: "SENDING_UNAVAILABLE" } });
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

describe("the order link", () => {
  type Context = Awaited<ReturnType<typeof setup>>;
  const sendLink = async (context: Context, reviewed = false) => {
    const result = await context.runtime.sendOrderLink({ chatId: chat, orderId, reviewed });
    await settle();
    return result.success ? result.data.messageId : result.error.code;
  };
  const retry = async (context: Context, messageId: string, reviewed = false) => {
    const result = await context.runtime.retryMessage({ messageId: messageId as NativeMessageId, reviewed });
    await settle();
    return result.success ? "ok" : result.error.code;
  };
  const taken = (context: Context) => context.database.getAllAsync<{ taken_state: string; url: string; text: string }>(
    "SELECT l.taken_state, l.url, m.text FROM whatsapp_link_messages l JOIN whatsapp_messages m ON m.id = l.message_id ORDER BY m.arrival_seq", []);
  /** Wakes the queue as the next drain or foreground would, once the backoff of the last try has passed. */
  const later = async (context: Context) => {
    context.clock.now = new Date(context.clock.now.getTime() + 600_000);
    context.runtime.sync.wake();
    await settle();
  };

  test("an accepted link is sent with core's text and recorded once", async () => {
    const context = await setup();
    context.native.willAnswer(accepted);
    await sendLink(context);
    expect(context.native.sent.map((item) => item.text)).toEqual(["Tu pedido #1042: https://kira.yoyos.lat/o/1"]);
    expect(await context.states()).toEqual(["sent"]);
    await later(context);
    expect(context.orders.recorded).toHaveLength(1);
    expect(await taken(context)).toMatchObject([{ taken_state: "recorded" }]);
  });

  test("a taken link is recorded after core returns, once per action, also after reopening the app", async () => {
    const context = await setup();
    await sendLink(context);
    context.orders.state.reachable = false;
    context.native.answer(accepted);
    await settle();
    expect(await taken(context)).toMatchObject([{ taken_state: "pending" }]);
    context.orders.state.reachable = true;
    context.clock.now = at("10:10");
    const reopened = runtimeOver(context.database, fakeNative(), context.clock, context.orders);
    await settle();
    reopened.runtime.sync.wake();
    await settle();
    reopened.runtime.sync.wake();
    await settle();
    expect(context.orders.recorded).toHaveLength(1);
    expect(await taken(context)).toMatchObject([{ taken_state: "recorded" }]);
  });

  test("a link that certainly did not leave records no action", async () => {
    const context = await setup();
    context.native.willAnswer(offline, { kind: "refused", code: 1 });
    const id = await sendLink(context);
    await retry(context, id!);
    await later(context);
    expect(context.orders.recorded).toEqual([]);
    expect(await taken(context)).toMatchObject([{ taken_state: "none" }]);
  });

  test("a link in doubt counts as taken, and its accepted retry records a second action", async () => {
    const context = await setup();
    context.native.willAnswer({ kind: "unconfirmed" }, offline, accepted);
    const id = await sendLink(context);
    await later(context);
    expect(context.orders.recorded).toHaveLength(1);
    await retry(context, id!);
    await later(context);
    expect(context.orders.recorded).toHaveLength(1);
    await retry(context, id!);
    await later(context);
    expect(context.orders.recorded).toHaveLength(2);
    expect(new Set(context.orders.recorded).size).toBe(2);
  });

  test("a late delivery signal never counts a taken link twice", async () => {
    const context = await setup();
    await context.runtime.reception.start();
    context.native.willAnswer({ kind: "unconfirmed" });
    await sendLink(context);
    await later(context);
    context.native.delivered(chat, "3EB0000000000000000001");
    await settle();
    await later(context);
    expect(await context.states()).toEqual(["sent"]);
    expect(context.orders.recorded).toHaveLength(1);
  });

  test("a link left as sending by a closed app counts as taken", async () => {
    const context = await setup();
    await sendLink(context); // never answered
    runtimeOver(context.database, fakeNative(), context.clock, context.orders);
    await settle();
    expect(await context.states()).toEqual(["in_doubt"]);
    await later(context);
    expect(context.orders.recorded).toHaveLength(1);
  });

  test("a link that did not leave is retried with the current text and link", async () => {
    const context = await setup();
    context.native.willAnswer(offline, accepted);
    const id = await sendLink(context);
    context.orders.state.current = readyLink("https://nueva.yoyos.lat/o/1");
    expect(await retry(context, id!)).toBe("ok");
    expect(context.native.sent.at(-1)).toMatchObject({ whatsappMessageId: "3EB0000000000000000001", text: "Tu pedido #1042: https://nueva.yoyos.lat/o/1" });
    expect(await taken(context)).toMatchObject([{ url: "https://nueva.yoyos.lat/o/1", text: "Tu pedido #1042: https://nueva.yoyos.lat/o/1" }]);
  });

  test("a link in doubt is retried with the same text, and not at all when its link changed", async () => {
    const context = await setup();
    context.native.willAnswer({ kind: "unconfirmed" }, offline);
    const id = await sendLink(context);
    const original = context.native.sent[0]!.text;
    context.orders.state.current = { ...readyLink(), kind: "ready", text: "otro texto" } as typeof context.orders.state.current;
    expect(await retry(context, id!)).toBe("ok");
    expect(context.native.sent[1]!.text).toBe(original);
    context.orders.state.current = readyLink("https://nueva.yoyos.lat/o/1");
    expect(await retry(context, id!)).toBe("LINK_NO_LONGER_WORKS");
    expect(context.native.sent).toHaveLength(2);
    // Enviar link skips it and creates a new message with the current link.
    context.native.willAnswer(accepted);
    expect(await sendLink(context)).not.toBe(id);
    expect(context.native.sent[2]!.text).toBe("Tu pedido #1042: https://nueva.yoyos.lat/o/1");
  });

  test("sending the order link retries its failed message instead of creating another", async () => {
    const context = await setup();
    context.native.willAnswer(offline, accepted, accepted);
    const id = await sendLink(context);
    context.clock.now = at("18:00");
    expect(await sendLink(context)).toBe(id);
    expect(await context.states()).toEqual(["sent"]);
    expect((await context.rows())[0]?.sent_at).toBe(at("18:00").getTime());
    // Once sent, another tap is a new message.
    expect(await sendLink(context)).not.toBe(id);
    expect(await context.states()).toEqual(["sent", "sent"]);
  });

  test("two quick taps on Enviar link send one message", async () => {
    const context = await setup();
    const both = await Promise.all([0, 1].map(() => context.runtime.sendOrderLink({ chatId: chat, orderId, reviewed: false })));
    await settle();
    expect(both.map((result) => result.success ? "ok" : result.error.code)).toEqual(["ok", "ALREADY_SENDING"]);
    expect(await sendLink(context)).toBe("ALREADY_SENDING");
    expect(context.native.sent).toHaveLength(1);
    expect(await context.states()).toEqual(["sending"]);
  });

  test("a due review, a cancelled order and a missing store link send nothing", async () => {
    const context = await setup();
    context.native.willAnswer(offline);
    const id = await sendLink(context);
    const cases = [
      [readyLink(undefined, true), "REVIEW_DUE"],
      [{ kind: "cancelled", number: 1042 }, "ORDER_CANCELLED"],
      [{ kind: "store_link_required", number: 1042 }, "STORE_LINK_REQUIRED"],
    ] as const;
    for (const [current, code] of cases) {
      context.orders.state.current = current;
      expect(await sendLink(context)).toBe(code);
      expect(await retry(context, id!)).toBe(code);
    }
    context.orders.state.reachable = false;
    expect(await sendLink(context)).toBe("LINK_UNREADABLE");
    expect(await retry(context, id!)).toBe("LINK_UNREADABLE");
    expect(context.native.sent).toHaveLength(1);
    expect(await context.states()).toEqual(["not_connected"]);
  });

  test("a confirmed review sends the link that is still marked as due", async () => {
    const context = await setup();
    context.orders.state.current = readyLink(undefined, true);
    context.native.willAnswer(accepted);
    await sendLink(context, true);
    expect(await context.states()).toEqual(["sent"]);
  });

  test("a phone linked by another company reads and sends nothing", async () => {
    const context = await setup({ link: "c2" as CompanyId });
    expect(await sendLink(context)).toBe("SENDING_UNAVAILABLE");
    expect(context.orders.state.reads).toBe(0);
    expect(context.native.sent).toEqual([]);
  });

  test("a message sent from the app reaches core with its sender, also when another person syncs it", async () => {
    const context = await setup();
    context.native.willAnswer(accepted);
    await context.database.execAsync("CREATE TRIGGER hold BEFORE UPDATE OF sync_state ON whatsapp_messages BEGIN SELECT RAISE(ABORT, 'hold'); END");
    await send(context);
    await context.database.execAsync("DROP TRIGGER hold");
    const other = runtimeOver(context.database, fakeNative(), context.clock);
    other.runtime.setIdentity({ companyId: company, userId: "u2" });
    other.runtime.sync.wake();
    await settle();
    expect(other.requests).toMatchObject([{ message: { sentFromApp: { userId: "u1" } } }]);
  });
});

describe("the queue of taken links", () => {
  const answer = (status: number, code: "API_ERROR" | "NETWORK_ERROR" | "SERVICE_UNAVAILABLE" | "PERMISSION_DENIED" = "API_ERROR") =>
    ({ code, message: "x", ...(status === 0 ? {} : { http: { status, body: {} } }) });

  test.each([
    ["400", answer(400), "dropped", 0], ["404", answer(404), "dropped", 0],
    ["503", answer(503, "SERVICE_UNAVAILABLE"), "pending", 1], ["no network", answer(0, "NETWORK_ERROR"), "pending", 1],
    ["403", answer(403, "PERMISSION_DENIED"), "pending", 0],
  ] as const)("an answer of %s leaves the link %s", async (_name, response, takenState, attempts) => {
    const context = await setup();
    context.orders.state.refusal = response;
    context.native.willAnswer(accepted);
    await context.runtime.sendOrderLink({ chatId: chat, orderId, reviewed: false });
    await settle();
    expect(await context.database.getAllAsync("SELECT taken_state, attempts FROM whatsapp_link_messages", []))
      .toEqual([{ taken_state: takenState, attempts }]);
  });
});

test("a row left as sending by two failed writes keeps its time when a later message is accepted", async () => {
  const context = await setup();
  await send(context, "uno");
  await context.database.execAsync("CREATE TRIGGER full BEFORE UPDATE ON whatsapp_messages BEGIN SELECT RAISE(ABORT, 'full'); END");
  context.native.answer(accepted);
  await settle();
  await context.database.execAsync("DROP TRIGGER full");
  context.clock.now = at("10:10");
  context.native.willAnswer({ kind: "accepted", timestamp: at("10:20").getTime() });
  await send(context, "dos");
  expect(await context.rows()).toMatchObject([{ send_state: "sending", sent_at: at("10:00").getTime() }, { send_state: "sent" }]);
});

test("a retry does not start once the chat moved to another number", async () => {
  const context = await setup();
  context.native.willAnswer(offline);
  const id = await send(context);
  await context.database.runAsync("UPDATE whatsapp_messages SET account_id = '9@lid' WHERE arrival_seq = (SELECT MIN(arrival_seq) FROM whatsapp_messages WHERE chat_id = ?)", [chat]);
  await context.database.runAsync("UPDATE whatsapp_messages SET arrival_seq = 100 WHERE arrival_seq = (SELECT MIN(arrival_seq) FROM whatsapp_messages WHERE chat_id = ?)", [chat]);
  const store = createSqliteMessageStore(createLocalSql(context.database), () => "11111111-0000-4000-8000-000000000000");
  expect(await store.startRetry(company, id, at("10:30"))).toEqual(ok("other_number"));
  expect(await context.states()).toEqual(["not_connected"]);
});
