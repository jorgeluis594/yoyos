import { createSqliteMessageStore } from "@mobile/features/whatsapp/infrastructure/sqlite-message-store";
import { createSqliteLinkStore } from "@mobile/features/whatsapp/infrastructure/sqlite-link-store";
import { createLocalSql } from "@mobile/features/whatsapp/infrastructure/local-sql";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";
import type { CompanyId, CoreMessageId, ImageDownloadReference, NativeMessageId, UserId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import type { InboundMessage, UnresolvedInboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import type { MessageStore, Placement } from "@mobile/features/whatsapp/application/ports";
import { sortCursorOf } from "@mobile/features/whatsapp/domain/stored-message";
import type { IdentityMapping } from "@mobile/features/whatsapp/domain/identity";

const company = "company-1" as CompanyId;
const otherCompany = "company-2" as CompanyId;

function text(n: number, chat = "2@lid", sentAt: Date | null = new Date(1000 * n)): InboundMessage {
  return {
    id: `wa-message:v1:m${n}` as NativeMessageId, accountId: "1@lid" as never, chatId: chat as never,
    whatsappMessageId: `W${n}` as never, direction: "incoming", sentAt, content: { type: "text", text: `hello ${n}` }, history: false,
  };
}
const image = (n: number): InboundMessage => ({
  ...text(n), content: { type: "image", caption: null, mimeType: "image/jpeg", size: 5, reference: "wa-image:v1:secret" as ImageDownloadReference },
});

async function setup() {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const sql = createLocalSql(database);
  let counter = 0;
  const links = createSqliteLinkStore(sql, () => `link-${++counter}`);
  const store = createSqliteMessageStore(sql, () => "11111111-0000-4000-8000-000000000000");
  const start = async (companyId: CompanyId) => {
    const started = await links.start(companyId, "u" as UserId, new Date(0));
    if (!started.success) throw new Error("link not started");
    return started.data;
  };
  const linked = async (companyId = company, claim = false): Promise<Placement> =>
    ({ kind: "linked", link: await start(companyId), claim });
  return { database, store, links, linked };
}

const now = new Date(10_000);

/** One message through the batch write, placed as given. */
const saveOnce = (store: MessageStore, message: InboundMessage, placement: Placement, at: Date) =>
  store.saveInboxBatch({ messages: [message], unresolved: [], mappings: [], deliveries: [], profiles: [] }, new Map([[message.accountId, placement]]), at);
const rowOf = (database: ReturnType<typeof openTestDatabase>, id: string) => database.getFirstAsync<Record<string, unknown>>("SELECT * FROM whatsapp_messages WHERE id = ?", [id]);

test("saveInboxBatch stores a new message and counts it as pending sync", async () => {
  const { database, store, linked } = await setup();
  const result = await saveOnce(store, text(1), await linked(company, true), now);
  expect(result).toEqual({ success: true, data: { stored: 1, duplicates: 0, pendingSync: 1, settled: 0, promoted: 0 } });
  expect(await rowOf(database, text(1).id)).toMatchObject({
    company_id: company, arrival_seq: 1, stored_at: now.getTime(), text: "hello 1", sync_state: "pending", sync_attempts: 0, next_attempt_at: now.getTime(),
  });
  database.close();
});

test("saveInboxBatch counts a stored message as a duplicate and keeps its row and sync state", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), placement, now);
  await store.markSynced(text(1), "core-1" as CoreMessageId, new Date(20_000));
  const again = await saveOnce(store, text(1), { kind: "orphan" }, new Date(30_000));
  expect(again).toEqual({ success: true, data: { stored: 0, duplicates: 1, pendingSync: 0, settled: 0, promoted: 0 } });
  expect(await rowOf(database, text(1).id)).toMatchObject({ arrival_seq: 1, stored_at: now.getTime(), sync_state: "synced", core_message_id: "core-1" });
  database.close();
});

test("saveInboxBatch claims the link and inserts the message in one transaction", async () => {
  const { database, store, links, linked } = await setup();
  await saveOnce(store, text(1), await linked(company, true), now);
  expect(await links.active()).toMatchObject({ data: { accountId: "1@lid" } });
  database.close();
});

test("saveInboxBatch leaves the link unclaimed when the insert fails", async () => {
  const { database, store, links, linked } = await setup();
  const placement = await linked(company, true);
  const broken = { ...text(1), content: { type: "text", text: null as never } } as InboundMessage;
  expect(await saveOnce(store, broken, placement, now)).toMatchObject({ success: false, error: { code: "LOCAL_STORAGE_FAILED" } });
  expect(await links.active()).toMatchObject({ data: { accountId: null } });
  expect(await saveOnce(store, text(1), placement, now)).toMatchObject({ success: true, data: { stored: 1 } });
  database.close();
});

test("assigns increasing arrival sequences", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  for (const n of [3, 1, 2]) await saveOnce(store, text(n), placement, now);
  expect(await rowOf(database, text(3).id)).toMatchObject({ arrival_seq: 1 });
  expect(await rowOf(database, text(1).id)).toMatchObject({ arrival_seq: 2 });
  expect(await rowOf(database, text(2).id)).toMatchObject({ arrival_seq: 3 });
  await store.saveInboxBatch({ messages: [text(4), text(5), text(4)], unresolved: [], mappings: [], deliveries: [], profiles: [] }, new Map([["1@lid" as never, placement]]), now);
  expect(await database.getAllAsync("SELECT id, arrival_seq FROM whatsapp_messages WHERE arrival_seq > 3 ORDER BY arrival_seq", [])).toEqual([
    { id: text(4).id, arrival_seq: 4 }, { id: text(5).id, arrival_seq: 5 },
  ]);
  database.close();
});

test("rejects text rows without text and image rows without reference", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  expect(await saveOnce(store, { ...text(1), content: { type: "text", text: null as never } }, placement, now)).toMatchObject({ success: false });
  const noReference = { ...image(2), content: { ...image(2).content, reference: null as never } } as InboundMessage;
  expect(await saveOnce(store, noReference, placement, now)).toMatchObject({ success: false });
  database.close();
});

test("rejects orphaned rows with a link, synced rows without core id and links without company", async () => {
  const { database, store, linked } = await setup();
  await saveOnce(store, text(1), await linked(), now);
  const run = (sql: string) => database.runAsync(sql, []);
  await expect(run("UPDATE whatsapp_messages SET sync_state = 'orphaned'")).rejects.toThrow();
  await expect(run("UPDATE whatsapp_messages SET sync_state = 'synced'")).rejects.toThrow();
  await expect(run("UPDATE whatsapp_messages SET company_id = NULL")).rejects.toThrow();
  database.close();
});

test("stores an orphan without link or company and never offers it for sync", async () => {
  const { database, store } = await setup();
  expect(await saveOnce(store, text(1), { kind: "orphan" }, now)).toEqual({ success: true, data: { stored: 1, duplicates: 0, pendingSync: 0, settled: 0, promoted: 0 } });
  expect(await rowOf(database, text(1).id)).toMatchObject({ link_id: null, company_id: null, sync_state: "orphaned" });
  expect(await store.nextPending(company, new Date(99_999), 10, "new", true)).toEqual({ success: true, data: [] });
  database.close();
});

test("nextPending returns due pending messages of the company in arrival order up to the limit", async () => {
  const { database, store, linked } = await setup();
  const mine = await linked();
  const theirs = await linked(otherCompany).catch(() => null);
  expect(theirs).toBeNull(); // only one active link per installation
  for (const n of [1, 2, 3, 4]) await saveOnce(store, text(n), mine, now);
  await saveOnce(store, { ...text(5), accountId: "9@lid" as never }, { kind: "orphan" }, now);
  await store.markRetry(text(2), 1, new Date(50_000));
  await store.markSynced(text(3), "c" as CoreMessageId, now);
  const due = await store.nextPending(company, new Date(20_000), 10, "new", true);
  expect(due.success && due.data.map((m) => m.id)).toEqual([text(1).id, text(4).id]);
  const limited = await store.nextPending(company, new Date(60_000), 2, "new", true);
  expect(limited.success && limited.data.map((m) => m.id)).toEqual([text(1).id, text(2).id]);
  expect(await store.nextPending(otherCompany, new Date(60_000), 10, "new", true)).toEqual({ success: true, data: [] });
  database.close();
});

test("markSynced does not overwrite a terminal state", async () => {
  const { database, store, linked } = await setup();
  await saveOnce(store, text(1), await linked(), now);
  await store.markRejected(text(1), "INVALID_INPUT", new Date(2));
  await store.markSynced(text(1), "core" as CoreMessageId, new Date(3));
  const rows = await store.listMessages(company, "2@lid" as WhatsAppChatId, { before: null, limit: 5 });
  expect(rows).toMatchObject({ data: [{ sync: { state: "rejected", code: "INVALID_INPUT", at: new Date(2) } }] });
  database.close();
});

test("markRetry and markRejected persist attempts, next attempt and error code", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), placement, now);
  await saveOnce(store, text(2), placement, now);
  await store.markRetry(text(1), 3, new Date(77_000));
  await store.markRejected(text(2), "PAYLOAD_TOO_LARGE", new Date(5));
  const rows = await store.listMessages(company, "2@lid" as WhatsAppChatId, { before: null, limit: 5 });
  expect(rows).toMatchObject({ data: [
    { id: text(2).id, sync: { state: "rejected", code: "PAYLOAD_TOO_LARGE" } },
    { id: text(1).id, sync: { state: "pending", attempts: 3, nextAttemptAt: new Date(77_000) } },
  ] });
  database.close();
});

test("listConversations groups by chat for the company with last message, count and unsynced", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1, "2@lid"), placement, now);
  await saveOnce(store, text(2, "3@lid", null), placement, now);
  await saveOnce(store, image(3), placement, now);
  await store.markSynced(text(1), "c" as CoreMessageId, now);
  const result = await store.listConversations(company);
  expect(result).toEqual({ success: true, data: [
    { chatId: "2@lid", accountId: "1@lid", contact: { phone: null, username: null }, customerName: null, lastIncomingCoreId: "c",
      lastMessage: { preview: null, type: "image", sentAt: new Date(3000), direction: "incoming", send: { kind: "sent" } }, messageCount: 2, unsynced: 1 },
    { chatId: "3@lid", accountId: "1@lid", contact: { phone: null, username: null }, customerName: null, lastIncomingCoreId: null,
      lastMessage: { preview: "hello 2", type: "text", sentAt: null, direction: "incoming", send: { kind: "sent" } }, messageCount: 1, unsynced: 1 },
  ] });
  expect(await store.listConversations(otherCompany)).toEqual({ success: true, data: [] });
  database.close();
});

test("listMessages pages by send time and ignores other companies", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  for (const n of [1, 2, 3, 4]) await saveOnce(store, text(n), placement, now);
  const chat = "2@lid" as WhatsAppChatId;
  const first = await store.listMessages(company, chat, { before: null, limit: 2 });
  expect(first.success && first.data.map((m) => m.arrivalSeq)).toEqual([4, 3]);
  const second = await store.listMessages(company, chat, { before: { sortAt: 3000, arrivalSeq: 3 }, limit: 5 });
  expect(second.success && second.data.map((m) => m.arrivalSeq)).toEqual([2, 1]);
  expect(await store.listMessages(otherCompany, chat, { before: null, limit: 5 })).toEqual({ success: true, data: [] });
  database.close();
});

test("the first chat page holds the newest messages by send time even when history arrived last", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  // Today's messages arrive first, then a history batch with older send times.
  for (const n of [50, 51]) await saveOnce(store, text(n), placement, now);
  for (const n of [10, 11, 12]) await saveOnce(store, text(n), placement, now);
  const chat = "2@lid" as WhatsAppChatId;
  const first = await store.listMessages(company, chat, { before: null, limit: 2 });
  expect(first.success && first.data.map((m) => m.id)).toEqual([text(51).id, text(50).id]);
  expect(first.success && first.data.map((m) => m.arrivalSeq)).toEqual([2, 1]);
  database.close();
});

test("loading older messages never returns a message newer than the oldest shown", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  for (const n of [50, 51, 10, 11, 12, 30]) await saveOnce(store, text(n), placement, now);
  const chat = "2@lid" as WhatsAppChatId;
  const shown = await store.listMessages(company, chat, { before: null, limit: 3 });
  if (!shown.success) throw new Error("read failed");
  const oldest = shown.data[shown.data.length - 1]!;
  const older = await store.listMessages(company, chat, { before: sortCursorOf(oldest), limit: 10 });
  expect(older.success && older.data.map((m) => m.id)).toEqual([text(12).id, text(11).id, text(10).id]);
  expect(older.success && older.data.every((m) => (m.sentAt?.getTime() ?? Infinity) < (oldest.sentAt?.getTime() ?? Infinity))).toBe(true);
  database.close();
});

test("undated messages sit after every dated message in arrival order", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1, "2@lid", null), placement, now);
  await saveOnce(store, text(2), placement, now);
  await saveOnce(store, text(3, "2@lid", null), placement, now);
  const chat = "2@lid" as WhatsAppChatId;
  const all = await store.listMessages(company, chat, { before: null, limit: 10 });
  expect(all.success && all.data.map((m) => m.arrivalSeq)).toEqual([3, 1, 2]);
  const page = await store.listMessages(company, chat, { before: { sortAt: 253402300800000, arrivalSeq: 3 }, limit: 10 });
  expect(page.success && page.data.map((m) => m.arrivalSeq)).toEqual([1, 2]);
  database.close();
});

test("orders conversations by the send time of their latest dated message, not by arrival", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  // Chat 2 got today's message first; chat 3's history, with older send times, arrived after.
  await saveOnce(store, text(100, "2@lid"), placement, now);
  await saveOnce(store, text(10, "3@lid"), placement, now);
  await saveOnce(store, text(20, "3@lid"), placement, now);
  const result = await store.listConversations(company);
  expect(result.success && result.data.map((c) => c.chatId)).toEqual(["2@lid", "3@lid"]);
  expect(result.success && result.data[1]?.lastMessage.sentAt).toEqual(new Date(20_000));
  database.close();
});

test("a conversation whose messages all lack a date goes last", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1, "3@lid", null), placement, now);
  await saveOnce(store, text(2, "2@lid"), placement, now);
  const result = await store.listConversations(company);
  expect(result.success && result.data.map((c) => c.chatId)).toEqual(["2@lid", "3@lid"]);
  expect(result.success && result.data[1]?.lastMessage.sentAt).toBeNull();
  database.close();
});

test("an undated latest message does not set the row's time or position", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1, "2@lid", new Date(5000)), placement, now);
  await saveOnce(store, text(2, "3@lid", new Date(9000)), placement, now);
  await saveOnce(store, text(3, "2@lid", null), placement, now);
  const result = await store.listConversations(company);
  expect(result.success && result.data.map((c) => c.chatId)).toEqual(["3@lid", "2@lid"]);
  expect(result.success && result.data[1]).toMatchObject({ lastMessage: { preview: "hello 1", sentAt: new Date(5000) }, messageCount: 2 });
  database.close();
});

test("conversations with the same time keep their arrival order", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1, "2@lid", new Date(5000)), placement, now);
  await saveOnce(store, { ...text(2, "3@lid", new Date(5000)) }, placement, now);
  const result = await store.listConversations(company);
  expect(result.success && result.data.map((c) => c.chatId)).toEqual(["3@lid", "2@lid"]);
  database.close();
});

test("listConversations carries the account, the latest mapped number and the username of each chat", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), placement, now);
  await store.saveInboxBatch({
    messages: [], unresolved: [],
    mappings: [{ accountId: "1@lid" as never, phoneId: "51987000114@s.whatsapp.net" as never, chatId: "2@lid" as never }],
    deliveries: [], profiles: [{ accountId: "1@lid" as never, chatId: "2@lid" as never, username: "lucia.pt" }],
  }, new Map(), now);
  const list = await store.listConversations(company);
  expect(list).toMatchObject({ data: [{ accountId: "1@lid", contact: { phone: "+51987000114", username: "lucia.pt" }, customerName: null }] });
  const header = await store.findConversationContact(company, "2@lid" as WhatsAppChatId);
  expect(header).toEqual({ success: true, data: { accountId: "1@lid", contact: { phone: "+51987000114", username: "lucia.pt" }, customerName: null } });
  expect(await store.findConversationContact(otherCompany, "2@lid" as WhatsAppChatId)).toEqual({ success: true, data: null });
  database.close();
});

const nameOf = (chat: string, customerName: string | null) => ({ accountId: "1@lid" as never, chatId: chat as never, customerName });

test("saving names deletes the name core reports as null and keeps contacts core did not answer", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1, "2@lid"), placement, now);
  await saveOnce(store, text(2, "3@lid"), placement, now);
  await saveOnce(store, text(3, "4@lid"), placement, now);
  await store.saveContactNames(company, [nameOf("2@lid", "Lucía Paredes"), nameOf("3@lid", "Rosa Huamán"), nameOf("4@lid", "Carla")], now);
  const names = async () => {
    const list = await store.listConversations(company);
    if (!list.success) throw new Error("list failed");
    return Object.fromEntries(list.data.map((row) => [row.chatId, row.customerName]));
  };
  expect(await names()).toEqual({ "2@lid": "Lucía Paredes", "3@lid": "Rosa Huamán", "4@lid": "Carla" });
  // Chat 3 is reported nameless, chat 4 is absent from the answer, chat 2 is renamed.
  await store.saveContactNames(company, [nameOf("3@lid", null), nameOf("2@lid", "Lucía P.")], now);
  expect(await names()).toEqual({ "2@lid": "Lucía P.", "3@lid": null, "4@lid": "Carla" });
  const header = await store.findConversationContact(company, "2@lid" as WhatsAppChatId);
  expect(header).toMatchObject({ data: { customerName: "Lucía P." } });
  // The same answer again changes nothing; a rename or a deletion does.
  expect(await store.saveContactNames(company, [nameOf("2@lid", "Lucía P.")], now)).toEqual({ success: true, data: false });
  expect(await store.saveContactNames(company, [nameOf("2@lid", "Lucía Paredes")], now)).toEqual({ success: true, data: true });
  expect(await store.saveContactNames(company, [nameOf("2@lid", null)], now)).toEqual({ success: true, data: true });
  expect(await store.saveContactNames(company, [nameOf("2@lid", null)], now)).toEqual({ success: true, data: false });
  database.close();
});

test("never lists a name saved for another company", async () => {
  const { database, store, linked } = await setup();
  await saveOnce(store, text(1), await linked(), now);
  await store.saveContactNames(otherCompany, [nameOf("2@lid", "Intruso")], now);
  expect(await store.listConversations(company)).toMatchObject({ data: [{ customerName: null }] });
  expect(await store.findConversationContact(company, "2@lid" as WhatsAppChatId)).toMatchObject({ data: { customerName: null } });
  database.close();
});

test("the list and chat queries use the send-time index", async () => {
  const { database } = await setup();
  const detail = async (sql: string, params: unknown[]) =>
    (await database.getAllAsync<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params as never)).map((row) => row.detail).join(" | ");
  const expr = "COALESCE(sent_at, 253402300800000)";
  const page = await detail(`SELECT * FROM whatsapp_messages WHERE company_id = ? AND chat_id = ? AND (${expr} < ? OR (${expr} = ? AND arrival_seq < ?)) ORDER BY ${expr} DESC, arrival_seq DESC LIMIT ?`, ["c", "x", 1, 1, 1, 30]);
  expect(page).toContain("whatsapp_messages_chat_sort");
  expect(page).not.toContain("TEMP B-TREE");
  const latest = await detail(`SELECT arrival_seq FROM whatsapp_messages d WHERE d.company_id = ? AND d.chat_id = ? AND COALESCE(d.sent_at, 253402300800000) < 253402300800000 ORDER BY COALESCE(d.sent_at, 253402300800000) DESC, d.arrival_seq DESC LIMIT 1`, ["c", "x"]);
  expect(latest).toContain("whatsapp_messages_chat_sort");
  database.close();
});

test("findByCoreMessageId finds the synced message of the company and null otherwise", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), placement, now);
  await saveOnce(store, text(2, "3@lid"), placement, now);
  await store.markSynced(text(2, "3@lid"), "core-2" as CoreMessageId, now);
  expect(await store.findByCoreMessageId(company, "core-2" as CoreMessageId)).toMatchObject({ success: true, data: { id: text(2).id, chatId: "3@lid", arrivalSeq: 2 } });
  expect(await store.findByCoreMessageId(otherCompany, "core-2" as CoreMessageId)).toEqual({ success: true, data: null });
  expect(await store.findByCoreMessageId(company, "core-9" as CoreMessageId)).toEqual({ success: true, data: null });
  database.close();
});

test("findByCoreMessageId uses the company and core message index", async () => {
  const { database } = await setup();
  const plan = await database.getAllAsync<{ detail: string }>(
    "EXPLAIN QUERY PLAN SELECT * FROM whatsapp_messages WHERE company_id = ? AND core_message_id = ?", ["c", "m"]);
  expect(plan.map((row) => row.detail).join(" ")).toContain("whatsapp_messages_core");
  database.close();
});

test("listFrom returns the chat messages from the cursor to the newest by send time, newest first, up to the limit", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  for (const n of [1, 2, 3, 4, 5]) await saveOnce(store, text(n, n === 3 ? "3@lid" : "2@lid"), placement, now);
  const chat = "2@lid" as WhatsAppChatId;
  const all = await store.listFrom(company, chat, { sortAt: 2000, arrivalSeq: 2 }, 10);
  expect(all.success && all.data.map((m) => m.arrivalSeq)).toEqual([5, 4, 2]);
  const limited = await store.listFrom(company, chat, { sortAt: 1000, arrivalSeq: 1 }, 2);
  expect(limited.success && limited.data.map((m) => m.arrivalSeq)).toEqual([5, 4]);
  expect(await store.listFrom(otherCompany, chat, { sortAt: 0, arrivalSeq: 0 }, 10)).toEqual({ success: true, data: [] });
  database.close();
});

test("findImage returns the reference for the company and null otherwise", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, image(1), placement, now);
  await saveOnce(store, text(2), placement, now);
  expect(await store.findImage(company, image(1).id)).toEqual({ success: true, data: { messageId: image(1).id, reference: "wa-image:v1:secret" } });
  expect(await store.findImage(otherCompany, image(1).id)).toEqual({ success: true, data: null });
  expect(await store.findImage(company, text(2).id)).toEqual({ success: true, data: null });
  database.close();
});

test("translates SQLite failures into LOCAL_STORAGE_FAILED without the original data", async () => {
  const { database, store } = await setup();
  database.close();
  const result = await store.nextPending(company, now, 1, "new", true);
  expect(result).toEqual({ success: false, error: { code: "LOCAL_STORAGE_FAILED", message: "Local storage failed" } });
});

test("saveInboxBatch accepts repeated claims by the same account", async () => {
  const { database, store, links, linked } = await setup();
  const placement = await linked(company, true);
  expect(await saveOnce(store, text(1), placement, now)).toMatchObject({ success: true, data: { stored: 1, pendingSync: 1 } });
  expect(await saveOnce(store, text(2), placement, now)).toMatchObject({ success: true, data: { stored: 1, pendingSync: 1 } });
  expect(await links.active()).toMatchObject({ data: { accountId: "1@lid" } });
  database.close();
});

test("saveInboxBatch stores a claim from another account as an orphan without throwing", async () => {
  const { database, store, links, linked } = await setup();
  const placement = await linked(company, true);
  await saveOnce(store, text(1), placement, now);
  const other = { ...text(2), accountId: "9@lid" as never };
  expect(await saveOnce(store, other, placement, now)).toMatchObject({ success: true, data: { stored: 1, pendingSync: 0 } });
  expect(await rowOf(database, other.id)).toMatchObject({ link_id: null, company_id: null, sync_state: "orphaned" });
  expect(await links.active()).toMatchObject({ data: { accountId: "1@lid" } });
  database.close();
});

test("nextRetryAt returns the earliest pending attempt of the company, or null", async () => {
  const { database, store, linked } = await setup();
  expect(await store.nextRetryAt(company, "new", true)).toEqual({ success: true, data: null });
  const mine = await linked();
  for (const n of [1, 2, 3]) await saveOnce(store, text(n), mine, now);
  await store.markRetry(text(1), 1, new Date(70_000));
  await store.markRetry(text(2), 1, new Date(50_000));
  await store.markSynced(text(3), "c" as CoreMessageId, now);
  expect(await store.nextRetryAt(company, "new", true)).toEqual({ success: true, data: new Date(50_000) });
  expect(await store.nextRetryAt(otherCompany, "new", true)).toEqual({ success: true, data: null });
  database.close();
});

test("without photos, only the messages that need nothing from WhatsApp are pending", async () => {
  const { database, store, linked } = await setup();
  const mine = await linked();
  for (const message of [image(1), text(2), image(3)]) await saveOnce(store, message, mine, now);
  await store.saveCoreImageId(image(3).id, "00000000-0000-4000-8000-0000000000aa");
  await store.markRetry(text(2), 1, new Date(50_000));
  expect(await store.nextPending(company, new Date(60_000), 10, "new", false)).toMatchObject({ data: [{ id: text(2).id }, { id: image(3).id }] });
  expect(await store.nextPending(company, new Date(60_000), 10, "new", true)).toMatchObject({ data: [{ id: image(1).id }, { id: text(2).id }, { id: image(3).id }] });
  await store.markSynced(image(3), "c" as CoreMessageId, now);
  expect(await store.nextRetryAt(company, "new", false)).toEqual({ success: true, data: new Date(50_000) });
  await store.markSynced(text(2), "c" as CoreMessageId, now);
  expect(await store.nextRetryAt(company, "new", false)).toEqual({ success: true, data: null });
  database.close();
});

test("saves and clears coreImageId", async () => {
  const { database, store, linked } = await setup();
  await saveOnce(store, image(1), await linked(), now);
  const coreImageId = "00000000-0000-4000-8000-000000000009";
  const read = async () => {
    const pending = await store.nextPending(company, now, 20, "new", true);
    return pending.success ? pending.data[0]?.coreImageId : "failed";
  };
  expect(await read()).toBeNull();
  expect(await store.saveCoreImageId(image(1).id, coreImageId)).toEqual({ success: true, data: undefined });
  expect(await read()).toBe(coreImageId);
  expect(await store.clearCoreImageId(image(1).id)).toEqual({ success: true, data: undefined });
  expect(await read()).toBeNull();
  database.close();
});

const lid = (n: number) => `${n}@lid` as never;
const phone = (n: number) => `${n}@s.whatsapp.net` as never;
const pending = (account: number, phoneNumber: number, id: string): UnresolvedInboundMessage =>
  ({ accountId: lid(account), phoneId: phone(phoneNumber), whatsappMessageId: id as never, draft: `wa-draft:v1:${id}` as never, history: false });
const mapping = (account: number, phoneNumber: number, chat: number): IdentityMapping =>
  ({ accountId: lid(account), phoneId: phone(phoneNumber), chatId: lid(chat) });
const noPlacements = new Map<never, Placement>();

test("saveInboxBatch writes mappings, messages and pending identities atomically", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked(company, true);
  const batch = { messages: [text(1), text(2)], unresolved: [pending(1, 9, "P1"), pending(1, 9, "P1")], mappings: [mapping(1, 8, 20), mapping(1, 8, 21)], deliveries: [], profiles: [] };
  expect(await store.saveInboxBatch(batch, new Map([["1@lid" as never, placement]]), now)).toEqual({ success: true, data: { stored: 2, duplicates: 0, pendingSync: 2, settled: 0, promoted: 0 } });
  expect(await database.getAllAsync("SELECT account_id, phone_id, chat_id FROM whatsapp_identity_mappings", [])).toEqual([{ account_id: "1@lid", phone_id: "8@s.whatsapp.net", chat_id: "21@lid" }]);
  expect(await database.getAllAsync("SELECT whatsapp_message_id, received_at FROM whatsapp_pending_identities", [])).toEqual([{ whatsapp_message_id: "P1", received_at: now.getTime() }]);
  // One broken message rolls the mapping, the other messages and the pending identity back together.
  const broken = { ...text(3), content: { type: "text", text: null as never } } as InboundMessage;
  const failed = await store.saveInboxBatch({ messages: [text(4), broken], unresolved: [pending(1, 7, "P2")], mappings: [mapping(1, 6, 30)], deliveries: [], profiles: [] }, new Map([["1@lid" as never, placement]]), now);
  expect(failed).toMatchObject({ success: false, error: { code: "LOCAL_STORAGE_FAILED" } });
  expect(await database.getAllAsync("SELECT id FROM whatsapp_messages", [])).toHaveLength(2);
  expect(await database.getAllAsync("SELECT 1 FROM whatsapp_identity_mappings", [])).toHaveLength(1);
  expect(await database.getAllAsync("SELECT 1 FROM whatsapp_pending_identities", [])).toHaveLength(1);
  database.close();
});

test("saveInboxBatch issues the same number of statements for a batch of 10 and of 40 messages", async () => {
  const counts: number[] = [];
  for (const size of [10, 40]) {
    const raw = openTestDatabase();
    await migrateWhatsAppDatabase(raw);
    let statements = 0;
    const counted = {
      execAsync: raw.execAsync,
      runAsync: (sql: string, params: never[]) => { statements += 1; return raw.runAsync(sql, params); },
      getFirstAsync: <T,>(sql: string, params: never[]) => { statements += 1; return raw.getFirstAsync<T>(sql, params); },
      getAllAsync: <T,>(sql: string, params: never[]) => { statements += 1; return raw.getAllAsync<T>(sql, params); },
    };
    const store = createSqliteMessageStore(createLocalSql(counted), () => "11111111-0000-4000-8000-000000000000");
    const links = createSqliteLinkStore(createLocalSql(raw), () => "link-1");
    const started = await links.start(company, "u" as UserId, new Date(0));
    if (!started.success) throw new Error("link not started");
    const placement: Placement = { kind: "linked", link: started.data, claim: false };
    const messages = Array.from({ length: size }, (_, i) => text(i + 1));
    await store.saveInboxBatch({ messages, unresolved: [], mappings: [], deliveries: [], profiles: [] }, new Map([["1@lid" as never, placement]]), now);
    counts.push(statements);
    raw.close();
  }
  expect(counts[1]).toBe(counts[0]);
});

test("nextResolvable returns only pending identities with a mapping of the same account", async () => {
  const { database, store } = await setup();
  await store.saveInboxBatch({ messages: [], unresolved: [pending(1, 9, "A"), pending(1, 8, "B"), pending(2, 9, "C")], mappings: [mapping(1, 9, 20), mapping(3, 8, 21)], deliveries: [], profiles: [] }, noPlacements, now);
  const all = await store.nextResolvable(null, 10);
  expect(all).toEqual({ success: true, data: [{ key: { accountId: "1@lid", phoneId: "9@s.whatsapp.net", whatsappMessageId: "A" }, draft: "wa-draft:v1:A", chatId: "20@lid", history: false }] });
  const keyed = await store.nextResolvable([{ accountId: lid(1), phoneId: phone(9) }, { accountId: lid(2), phoneId: phone(9) }], 10);
  expect(keyed.success && keyed.data.map((item) => item.key.whatsappMessageId)).toEqual(["A"]);
  expect(await store.nextResolvable([{ accountId: lid(1), phoneId: phone(8) }], 10)).toEqual({ success: true, data: [] });
  expect(await store.nextResolvable([], 10)).toEqual({ success: true, data: [] });
  database.close();
});

test("nextResolvable honors the limit across chunks of lookups and uses the primary keys", async () => {
  const { database, store } = await setup();
  const count = 450;
  const unresolved = Array.from({ length: count }, (_, i) => pending(1, i + 1, `M${i}`));
  const mappings = Array.from({ length: count }, (_, i) => mapping(1, i + 1, i + 1000));
  await store.saveInboxBatch({ messages: [], unresolved, mappings, deliveries: [], profiles: [] }, noPlacements, now);
  const lookups = Array.from({ length: count }, (_, i) => ({ accountId: lid(1), phoneId: phone(i + 1) }));
  const page = await store.nextResolvable(lookups, 100);
  expect(page.success && page.data).toHaveLength(100);
  const rest = await store.nextResolvable(lookups, 1000);
  expect(rest.success && rest.data).toHaveLength(count);
  const plan = await database.getAllAsync<{ detail: string }>(
    "EXPLAIN QUERY PLAN SELECT p.draft FROM whatsapp_pending_identities p JOIN whatsapp_identity_mappings m ON m.account_id = p.account_id AND m.phone_id = p.phone_id WHERE (p.account_id, p.phone_id) IN (VALUES (?, ?))", ["1@lid", "1@s.whatsapp.net"]);
  expect(plan.map((row) => row.detail).join(" ")).toContain("sqlite_autoindex_whatsapp_pending_identities_1");
  database.close();
});

test("countPendingIdentities counts only the given account", async () => {
  const { database, store } = await setup();
  await store.saveInboxBatch({ messages: [], unresolved: [pending(1, 9, "A"), pending(1, 8, "B"), pending(2, 9, "C")], mappings: [], deliveries: [], profiles: [] }, noPlacements, now);
  expect(await store.countPendingIdentities(lid(1))).toEqual({ success: true, data: 2 });
  expect(await store.countPendingIdentities(lid(2))).toEqual({ success: true, data: 1 });
  expect(await store.countPendingIdentities(lid(3))).toEqual({ success: true, data: 0 });
  database.close();
});

test("saveResolved stores each message once and deletes its pending row", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked(company, true);
  const placements = new Map([["1@lid" as never, placement]]);
  await store.saveInboxBatch({ messages: [], unresolved: [pending(1, 9, "A"), pending(1, 8, "B"), pending(1, 7, "C")], mappings: [], deliveries: [], profiles: [] }, placements, now);
  const message = { ...text(1), whatsappMessageId: "A" as never };
  const resolved = [{ key: pending(1, 9, "A") as never, message }];
  const dropped = [pending(1, 8, "B")];
  expect(await store.saveResolved(resolved, dropped, placements, now)).toEqual({ success: true, data: { stored: 1, duplicates: 0, pendingSync: 1, settled: 0, promoted: 0 } });
  expect(await database.getAllAsync("SELECT whatsapp_message_id FROM whatsapp_pending_identities", [])).toEqual([{ whatsapp_message_id: "C" }]);
  expect(await database.getFirstAsync("SELECT account_id FROM whatsapp_links", [])).toEqual({ account_id: "1@lid" });
  // The same resolution again stores nothing new.
  expect(await store.saveResolved(resolved, [], placements, now)).toEqual({ success: true, data: { stored: 0, duplicates: 1, pendingSync: 0, settled: 0, promoted: 0 } });
  expect(await database.getAllAsync("SELECT id FROM whatsapp_messages", [])).toHaveLength(1);
  database.close();
});

test("the link claim goes to the first account with a new message when the claimant's messages are all duplicates", async () => {
  const { database, store, links, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), { kind: "orphan" }, now); // account 1@lid already stored (an orphan)
  const claimant = { ...placement, claim: true } as Placement;
  const other = { ...text(2), accountId: "9@lid" as never };
  const placements = new Map<never, Placement>([["1@lid" as never, claimant], ["9@lid" as never, { kind: "orphan" }]]);
  expect(await store.saveInboxBatch({ messages: [text(1), other], unresolved: [], mappings: [], deliveries: [], profiles: [] }, placements, now))
    .toEqual({ success: true, data: { stored: 1, duplicates: 1, pendingSync: 1, settled: 0, promoted: 0 } });
  expect(await links.active()).toMatchObject({ data: { accountId: "9@lid" } });
  expect(await rowOf(database, other.id)).toMatchObject({ sync_state: "pending" });
  database.close();
});

test("nextPending returns the chat's latest mapped number and its username", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked(company, true);
  const placements = new Map([["1@lid" as never, placement]]);
  const phoneId = (digits: string) => `${digits}@s.whatsapp.net` as never;
  const old = new Date(1_000);
  const recent = new Date(2_000);
  await store.saveInboxBatch({ messages: [text(1)], unresolved: [], mappings: [{ accountId: lid(1), phoneId: phoneId("51900000001"), chatId: lid(2) }], deliveries: [], profiles: [] }, placements, old);
  await store.saveInboxBatch({
    messages: [text(2, "3@lid")], unresolved: [], deliveries: [], profiles: [{ accountId: lid(1), chatId: lid(2), username: "carla.rios" }],
    mappings: [{ accountId: lid(1), phoneId: phoneId("51911222333"), chatId: lid(2) }],
  }, placements, recent);
  const pending = await store.nextPending(company, new Date(99_999), 10, "new", true);
  if (!pending.success) throw new Error("read failed");
  expect(pending.data.map((message) => [message.chatId, message.contact])).toEqual([
    ["2@lid", { phone: "+51911222333", username: "carla.rios" }],
    ["3@lid", { phone: null, username: null }],
  ]);
  // Two phones for one chat: the one mapped last wins, then the greatest phone id.
  await store.saveInboxBatch({ messages: [], unresolved: [], deliveries: [], profiles: [], mappings: [
    { accountId: lid(1), phoneId: phoneId("51922000000"), chatId: lid(2) }, { accountId: lid(1), phoneId: phoneId("51933000000"), chatId: lid(2) },
  ] }, placements, recent);
  const again = await store.nextPending(company, new Date(99_999), 10, "new", true);
  expect(again.success && again.data[0]?.contact.phone).toBe("+51933000000");
  // A profile for a chat without messages is kept and used by its first message.
  await store.saveInboxBatch({ messages: [], unresolved: [], mappings: [], deliveries: [], profiles: [{ accountId: lid(1), chatId: lid(4), username: "later" }] }, placements, recent);
  await store.saveInboxBatch({ messages: [text(5, "4@lid")], unresolved: [], mappings: [], deliveries: [], profiles: [] }, placements, recent);
  const last = await store.nextPending(company, new Date(99_999), 10, "new", true);
  expect(last.success && last.data.at(-1)?.contact).toEqual({ phone: null, username: "later" });
  database.close();
});

test("saveInboxBatch keeps every statement under SQLite's 999 bound-parameter limit", async () => {
  const { database, links } = await setup();
  const limited = {
    ...database,
    runAsync: async (sql: string, params: never[]) => { if (params.length > 999) throw new Error("too many SQL variables"); return database.runAsync(sql, params); },
    getAllAsync: async <T,>(sql: string, params: never[]) => { if (params.length > 999) throw new Error("too many SQL variables"); return database.getAllAsync<T>(sql, params); },
    getFirstAsync: async <T,>(sql: string, params: never[]) => { if (params.length > 999) throw new Error("too many SQL variables"); return database.getFirstAsync<T>(sql, params); },
  };
  const store = createSqliteMessageStore(createLocalSql(limited), () => "11111111-0000-4000-8000-000000000000");
  void links;
  const mappings = Array.from({ length: 600 }, (_, i) => mapping(1, i + 1, i + 1000));
  const profiles = Array.from({ length: 600 }, (_, i) => ({ accountId: lid(1), chatId: lid(i + 1000), username: `user${i}` }));
  expect(await store.saveInboxBatch({ messages: [], unresolved: [], mappings, profiles, deliveries: [] }, noPlacements, now)).toMatchObject({ success: true });
  expect(await database.getAllAsync("SELECT 1 FROM whatsapp_identity_mappings", [])).toHaveLength(600);
  expect(await database.getAllAsync("SELECT 1 FROM whatsapp_contact_profiles", [])).toHaveLength(600);
  database.close();
});

const past = (message: InboundMessage): InboundMessage => ({ ...message, history: true });

test("history then new, whatever its upload state, leaves one pending new message", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  for (const n of [1, 2, 3]) await saveOnce(store, past(image(n)), placement, now);
  await saveOnce(store, past({ ...text(4), accountId: "9@lid" as never }), { kind: "orphan" }, now);
  await database.runAsync("UPDATE whatsapp_messages SET core_image_id = 'img', sync_attempts = 3, next_attempt_at = 90000 WHERE sync_state = 'pending'", []);
  await database.runAsync("UPDATE whatsapp_messages SET sync_state = 'synced', core_message_id = 'core-2', synced_at = 1, next_attempt_at = NULL WHERE id = ?", [text(2).id]);
  await database.runAsync("UPDATE whatsapp_messages SET sync_state = 'rejected', sync_error_code = 'INVALID_INPUT', rejected_at = 1, next_attempt_at = NULL WHERE id = ?", [text(3).id]);

  const fresh = (n: number): InboundMessage => ({ ...image(n), content: { ...image(n).content, reference: `wa-image:v1:new-${n}` as ImageDownloadReference } as never });
  const later = new Date(20_000);
  for (const n of [1, 2, 3]) {
    expect(await saveOnce(store, fresh(n), placement, later)).toEqual({ success: true, data: { stored: 0, duplicates: 1, pendingSync: 0, settled: 0, promoted: 1 } });
    expect(await rowOf(database, text(n).id)).toMatchObject({
      history: 0, sync_state: "pending", sync_attempts: 0, next_attempt_at: later.getTime(), sync_error_code: null, rejected_at: null,
      image_reference: `wa-image:v1:new-${n}`, core_image_id: "img", arrival_seq: n, stored_at: now.getTime(),
    });
  }
  await saveOnce(store, { ...text(4), accountId: "9@lid" as never }, { kind: "orphan" }, later);
  expect(await rowOf(database, text(4).id)).toMatchObject({ history: 0, sync_state: "orphaned", next_attempt_at: null });
  expect(await database.getAllAsync("SELECT id FROM whatsapp_messages", [])).toHaveLength(4);
  database.close();
});

test("new then history changes nothing", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), placement, now);
  await store.markSynced(text(1), "core-1" as CoreMessageId, now);
  const before = await rowOf(database, text(1).id);
  expect(await saveOnce(store, past(text(1)), placement, new Date(30_000))).toMatchObject({ data: { stored: 0, duplicates: 1, promoted: 0 } });
  expect(await rowOf(database, text(1).id)).toEqual(before);
  database.close();
});

test("both copies in one batch are stored once as new", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  const placements = new Map([["1@lid" as never, placement]]);
  for (const [n, messages] of [[1, [past(text(1)), text(1)]], [2, [text(2), past(text(2))]]] as const) {
    expect(await store.saveInboxBatch({ messages, unresolved: [], mappings: [], deliveries: [], profiles: [] }, placements, now))
      .toMatchObject({ data: { stored: 1, duplicates: 1, promoted: 0 } });
    expect(await rowOf(database, text(n).id)).toMatchObject({ history: 0, sync_state: "pending" });
  }
  database.close();
});

const unidentified = (n: number, history: boolean): UnresolvedInboundMessage =>
  ({ accountId: "1@lid" as never, phoneId: "51999@s.whatsapp.net" as never, whatsappMessageId: `W${n}` as never, draft: `wa-draft:v1:${n}-${history}` as never, history });
const verified: IdentityMapping = { accountId: "1@lid" as never, phoneId: "51999@s.whatsapp.net" as never, chatId: "2@lid" as never };
const saveUnresolved = (store: MessageStore, unresolved: readonly UnresolvedInboundMessage[], mappings: readonly IdentityMapping[] = []) =>
  store.saveInboxBatch({ messages: [], unresolved, mappings, deliveries: [], profiles: [] }, new Map(), now);

test("an unidentified history message is history when it is resolved", async () => {
  const { database, store } = await setup();
  await saveUnresolved(store, [unidentified(1, true)], [verified]);
  expect(await store.nextResolvable(null, 10)).toMatchObject({ data: [{ history: true }] });
  database.close();
});

test("an unidentified message that also arrives as new is resolved as new", async () => {
  const { database, store } = await setup();
  await saveUnresolved(store, [unidentified(1, true)], [verified]);
  await saveUnresolved(store, [unidentified(1, false)]);
  await saveUnresolved(store, [unidentified(1, true)]);
  expect(await store.nextResolvable(null, 10)).toMatchObject({ data: [{ history: false, draft: "wa-draft:v1:1-false" }] });
  await saveUnresolved(store, [unidentified(2, false), unidentified(2, true)]);
  expect(await database.getAllAsync("SELECT history FROM whatsapp_pending_identities", [])).toEqual([{ history: 0 }, { history: 0 }]);
  database.close();
});

test("unsynced and pending identities count new messages only", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, text(1), placement, now);
  await saveOnce(store, past(text(2)), placement, now);
  await saveUnresolved(store, [unidentified(3, true), unidentified(4, false)]);
  expect(await store.listConversations(company)).toMatchObject({ data: [{ messageCount: 2, unsynced: 1 }] });
  expect(await store.countPendingIdentities("1@lid" as never)).toEqual({ success: true, data: 1 });
  database.close();
});

test("a message that becomes new during its history upload stays pending", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  await saveOnce(store, past(text(1)), placement, now);
  await saveOnce(store, text(1), placement, now); // arrives while the history copy is being sent
  await store.markSynced(past(text(1)), "core-1" as CoreMessageId, now);
  await store.markRetry(past(text(1)), 4, new Date(90_000));
  await store.markRejected(past(text(1)), "INVALID_INPUT", now);
  expect(await rowOf(database, text(1).id)).toMatchObject({ history: 0, sync_state: "pending", sync_attempts: 0, next_attempt_at: now.getTime(), core_message_id: null });
  await store.markSynced(text(1), "core-1" as CoreMessageId, now);
  expect(await rowOf(database, text(1).id)).toMatchObject({ sync_state: "synced" });
  database.close();
});

test("the next new message is found through the index with 6,000 history messages waiting", async () => {
  const { database, store, linked } = await setup();
  const placement = await linked();
  const placements = new Map([["1@lid" as never, placement]]);
  for (let from = 0; from < 6000; from += 100) {
    const messages = Array.from({ length: 100 }, (_, i) => past(text(from + i + 1)));
    await store.saveInboxBatch({ messages, unresolved: [], mappings: [], deliveries: [], profiles: [] }, placements, now);
  }
  await saveOnce(store, text(9000), placement, now);
  for (const [kind, expected] of [["new", text(9000)], ["history", text(1)]] as const) {
    expect(await store.nextPending(company, now, 1, kind, true)).toMatchObject({ data: [{ id: expected.id }] });
  }
  const statements: string[] = [];
  const spy = createSqliteMessageStore(createLocalSql({
    ...database, getAllAsync: <T,>(sql: string, params: never[]) => { statements.push(sql); return database.getAllAsync<T>(sql, params); },
  }), () => "11111111-0000-4000-8000-000000000000");
  await spy.nextPending(company, now, 1, "new", true);
  for (const history of [0, 1]) {
    const plan = await database.getAllAsync<{ detail: string }>(`EXPLAIN QUERY PLAN ${statements[0]}`, [company, history, now.getTime(), 1]);
    const details = plan.map((row) => row.detail).join(" | ");
    expect(details).toContain("USING INDEX whatsapp_messages_outbox (company_id=? AND history=?)");
    expect(details).not.toMatch(/SCAN m\b/);
  }
  database.close();
});
