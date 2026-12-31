import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { countNewChatsPerBucket, findLastBuyerMessage, findRecentChatMessages, firstMessageReceivedAt } from "@core/src/features/chats/composition";
import { storeOnce } from "@core/src/features/chats/store-mobile-message";
import type { NewMobileMessage } from "@core/src/features/chats/domain/mobile-message";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

async function company() {
  const id = randomUUID();
  await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Recent context", country: "PE" } }));
  return { id, cleanup: () => withTenantIsolation(id, async () => {
    await prisma.chatMessage.deleteMany({ where: { companyId: id } });
    await prisma.chat.deleteMany({ where: { companyId: id } });
    await prisma.contact.deleteMany({ where: { companyId: id } });
    await prisma.company.deleteMany({ where: { id } });
  }) };
}

const hour = 3_600_000;
const now = new Date("2026-10-30T12:00:00Z");
const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * hour);

async function chatWithMessages(spec: ReadonlyArray<Readonly<{ key: string; direction?: "incoming" | "outgoing"; sentAt: Date | null; text?: string }>>) {
  const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
  const chat = await prisma.chat.create({ data: { contactId: contact.id } });
  const ids = new Map<string, string>();
  for (const message of spec) {
    const row = await prisma.chatMessage.create({ data: { chatId: chat.id, externalId: message.key, whatsappMessageId: message.key, direction: message.direction ?? "incoming",
      source: (message.direction ?? "incoming") === "incoming" ? "contact" : "seller", type: "text", text: message.text ?? message.key, sentAt: message.sentAt, receivedAt: now, uploadedByUserId: "uploader" } });
    ids.set(message.key, row.id);
  }
  return { chat, ids };
}

test("recent context messages include both directions within 48 hours, never another chat, and skip messages without sentAt", async () => {
  const [a, b] = [await company(), await company()];
  try {
    const { chat, ids, otherChat } = await withTenantIsolation(a.id, async () => {
      const own = await chatWithMessages([
        { key: "old", sentAt: at(60) },
        ...Array.from({ length: 20 }, (_, index) => ({ key: `m${index + 1}`, direction: index % 2 ? "outgoing" as const : "incoming" as const, sentAt: at(47 - index * 2) })),
        { key: "unsent", sentAt: null },
        { key: "current", sentAt: at(1) },
        { key: "later", sentAt: at(0.5) },
      ]);
      const other = await chatWithMessages([{ key: "elsewhere", sentAt: at(2) }]);
      return { ...own, otherChat: other.chat };
    });
    const query = (chatId: string, limit: number) => ({ chatId, anchor: at(1), messageId: ids.get("current")!, limit, windowHours: 48 });
    await withTenantIsolation(a.id, async () => {
      const found = await findRecentChatMessages(query(chat.id, 12));
      expect(found.success).toBe(true);
      if (!found.success) return;
      expect(found.data.map(({ id }) => id)).toEqual(Array.from({ length: 12 }, (_, index) => ids.get(`m${20 - index}`)));
      expect(new Set(found.data.map(({ direction }) => direction))).toEqual(new Set(["incoming", "outgoing"]));
      expect(found.data[0]).toMatchObject({ type: "text", text: "m20", caption: null, imageId: null, sentAt: at(47 - 19 * 2) });
      const wide = await findRecentChatMessages(query(chat.id, 100));
      expect(wide.success && wide.data.map(({ id }) => id)).toEqual(Array.from({ length: 20 }, (_, index) => ids.get(`m${20 - index}`)));
      const other = await findRecentChatMessages(query(otherChat.id, 12));
      expect(other.success && other.data.map(({ text }) => text)).toEqual(["elsewhere"]);
    });
    await withTenantIsolation(b.id, async () => {
      expect(await findRecentChatMessages(query(chat.id, 12))).toEqual({ success: true, data: [] });
    });
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("recent context messages break a tie on sentAt by id and exclude the anchor message itself", async () => {
  const a = await company();
  try {
    await withTenantIsolation(a.id, async () => {
      const { chat, ids } = await chatWithMessages([{ key: "p", sentAt: at(3) }, { key: "q", sentAt: at(3) }, { key: "r", sentAt: at(3) }]);
      const sorted = [...ids.entries()].sort(([, left], [, right]) => (left < right ? -1 : 1));
      const middle = sorted[1]!;
      const found = await findRecentChatMessages({ chatId: chat.id, anchor: at(3), messageId: middle[1], limit: 12, windowHours: 48 });
      expect(found.success && found.data.map(({ id }) => id)).toEqual([sorted[0]![1]]);
    });
  } finally { await a.cleanup(); }
});

/** Stores at the reception time the test states: core takes it from its clock, under the contact lock. */
async function storeAt(input: NewMobileMessage & Readonly<{ receivedAt?: Date }>) {
  vi.useFakeTimers({ toFake: ["Date"], now: input.receivedAt });
  try { return await storeOnce(input); }
  finally { vi.useRealTimers(); }
}
const incoming = (companyId: string, contact: string, key: string, sentAt: Date | null, receivedAt: Date, direction: "incoming" | "outgoing" = "incoming") => ({
  id: randomUUID(), companyId, uploadedByUserId: "uploader", registeredBySessionId: "session", externalId: `wa-message:v1:${Buffer.from(JSON.stringify(["999@lid", `${contact}@lid`, key])).toString("base64url")}`, accountId: "999@lid", remoteChatId: `${contact}@lid`,
  whatsappMessageId: key, direction, sentAt, receivedAt, contact: {}, history: false, content: { type: "text", text: key },
}) as unknown as NewMobileMessage & { receivedAt: Date };
const firstIncoming = (companyId: string, contact: string) => withTenantIsolation(companyId, async () => {
  const found = await prisma.contact.findFirstOrThrow({ where: { whatsappLid: `${contact}@lid` } });
  return (await prisma.chat.findFirstOrThrow({ where: { contactId: found.id } })).firstIncomingAt;
});

test("keeps the earliest incoming time when an older message arrives after a newer one", async () => {
  const a = await company();
  try {
    const sunday = new Date("2026-11-09T04:50:00.000Z"); // Sunday 8 nov 23:50 Lima
    const stored = new Date("2026-11-09T05:20:00.000Z"); // Monday 00:20 Lima
    expect(await storeAt(incoming(a.id, "1001", "m-new", sunday, stored))).toMatchObject({ success: true });
    expect(await firstIncoming(a.id, "1001")).toEqual(sunday);
    const older = new Date("2026-11-08T10:00:00.000Z");
    await storeAt(incoming(a.id, "1001", "m-old", older, stored));
    expect(await firstIncoming(a.id, "1001")).toEqual(older);
    await storeAt(incoming(a.id, "1001", "m-newer", new Date("2026-11-09T04:55:00.000Z"), stored));
    expect(await firstIncoming(a.id, "1001")).toEqual(older);
    await storeAt(incoming(a.id, "1002", "m-nodate", null, stored));
    expect(await firstIncoming(a.id, "1002")).toEqual(stored);
    await storeAt(incoming(a.id, "1003", "m-future", new Date("2026-11-20T00:00:00.000Z"), stored));
    expect(await firstIncoming(a.id, "1003")).toEqual(stored);
  } finally { await a.cleanup(); }
});

test("a chat opened by the seller gets its first incoming time from the contact's reply", async () => {
  const a = await company();
  try {
    const out = new Date("2026-11-08T15:00:00.000Z"), reply = new Date("2026-11-09T15:00:00.000Z");
    await storeAt(incoming(a.id, "1004", "m-out", out, out, "outgoing"));
    expect(await firstIncoming(a.id, "1004")).toBeNull();
    await storeAt(incoming(a.id, "1004", "m-reply", reply, reply));
    expect(await firstIncoming(a.id, "1004")).toEqual(reply);
  } finally { await a.cleanup(); }
});

async function chatWithFirstIncoming(firstIncomingAt: Date | null, createdAt?: Date) {
  const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
  return await prisma.chat.create({ data: { contactId: contact.id, firstIncomingAt, ...(createdAt ? { createdAt } : {}) } });
}

test("counts new chats per bucket, bounds included at the start and excluded at the end", async () => {
  const a = await company();
  try {
    const bounds = [new Date("2026-11-09T05:00:00.000Z"), new Date("2026-11-16T05:00:00.000Z"), new Date("2026-11-23T05:00:00.000Z")];
    await withTenantIsolation(a.id, async () => {
      for (const at of ["2026-11-09T04:59:59.999Z", "2026-11-09T05:00:00.000Z", "2026-11-16T04:59:59.999Z", "2026-11-16T05:00:00.000Z", "2026-11-23T04:59:59.999Z", "2026-11-23T05:00:00.000Z"])
        await chatWithFirstIncoming(new Date(at));
      await chatWithFirstIncoming(null);
      expect(await countNewChatsPerBucket(bounds)).toEqual({ success: true, data: [2, 2] });
      expect(await countNewChatsPerBucket([bounds[1]!, bounds[2]!])).toEqual({ success: true, data: [2] });
    });
  } finally { await a.cleanup(); }
});

test("reads the company's first stored message time from its earliest chat", async () => {
  const a = await company();
  try {
    await withTenantIsolation(a.id, async () => {
      expect(await firstMessageReceivedAt()).toEqual({ success: true, data: null });
      await chatWithFirstIncoming(null, new Date("2026-11-12T10:00:00.000Z"));
      await chatWithFirstIncoming(null, new Date("2026-11-03T10:00:00.000Z"));
      expect(await firstMessageReceivedAt()).toEqual({ success: true, data: new Date("2026-11-03T10:00:00.000Z") });
    });
  } finally { await a.cleanup(); }
});

test("never counts or returns another company's chats", async () => {
  const [a, b] = [await company(), await company()];
  try {
    const bounds = [new Date("2026-11-09T05:00:00.000Z"), new Date("2026-11-16T05:00:00.000Z")];
    await withTenantIsolation(a.id, async () => { await chatWithFirstIncoming(new Date("2026-11-10T10:00:00.000Z"), new Date("2026-11-01T00:00:00.000Z")); });
    await withTenantIsolation(b.id, async () => {
      expect(await countNewChatsPerBucket(bounds)).toEqual({ success: true, data: [0] });
      expect(await firstMessageReceivedAt()).toEqual({ success: true, data: null });
    });
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("the backfill sets each development chat's first incoming time from its earliest incoming message", async () => {
  const a = await company();
  try {
    const migrations = path.resolve(__dirname, "../../../../prisma/migrations");
    const dir = readdirSync(migrations).find((name) => name.endsWith("_add_chat_first_incoming_at"))!;
    const sql = readFileSync(path.join(migrations, dir, "migration.sql"), "utf8");
    const backfill = sql.slice(sql.indexOf("UPDATE")).replace(/\nCOMMIT;\s*$/, "").trim();
    const received = new Date("2026-11-09T05:20:00.000Z");
    const { first, seller } = await withTenantIsolation(a.id, async () => {
      const make = async (messages: ReadonlyArray<Readonly<{ key: string; direction: "incoming" | "outgoing"; sentAt: Date | null }>>) => {
        const { chat } = await chatWithMessages(messages.map((m) => ({ key: m.key, direction: m.direction, sentAt: m.sentAt })));
        await prisma.chatMessage.updateMany({ where: { chatId: chat.id }, data: { receivedAt: received } });
        return chat;
      };
      return {
        first: await make([{ key: "b1", direction: "incoming", sentAt: new Date("2026-11-09T04:50:00.000Z") }, { key: "b2", direction: "incoming", sentAt: new Date("2026-11-08T10:00:00.000Z") }, { key: "b3", direction: "incoming", sentAt: null }]),
        seller: await make([{ key: "b4", direction: "outgoing", sentAt: new Date("2026-11-08T10:00:00.000Z") }]),
      };
    });
    await withTenantIsolation(a.id, async () => { await prisma.$executeRawUnsafe(backfill); });
    const read = (id: string) => withTenantIsolation(a.id, async () => (await prisma.chat.findFirstOrThrow({ where: { id } })).firstIncomingAt);
    expect(await read(first.id)).toEqual(new Date("2026-11-08T10:00:00.000Z"));
    expect(await read(seller.id)).toBeNull();
  } finally { await a.cleanup(); }
});

test("the last message of a chat is the latest by the time it counts from, however far ahead a phone's clock is", async () => {
  const a = await company();
  try {
    await withTenantIsolation(a.id, async () => {
      // Both arrived `now`: the first one's clock is a day ahead, so it counts from when it arrived; the second one has no send time.
      const { chat } = await chatWithMessages([{ key: "ahead", sentAt: at(-24) }, { key: "earlier", sentAt: at(2) }]);
      expect(await findLastBuyerMessage(chat.id)).toEqual({ success: true, data: { at: now, sentAt: at(-24) } });
      await prisma.chatMessage.create({ data: { chatId: chat.id, externalId: "later", whatsappMessageId: "later", direction: "incoming", source: "contact",
        type: "text", text: "later", sentAt: at(-1), receivedAt: at(-0.5), uploadedByUserId: "uploader" } });
      expect(await findLastBuyerMessage(chat.id)).toEqual({ success: true, data: { at: at(-0.5), sentAt: at(-1) } });
    });
  } finally { await a.cleanup(); }
});
