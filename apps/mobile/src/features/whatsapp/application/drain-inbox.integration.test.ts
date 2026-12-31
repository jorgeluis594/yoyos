import { fakeOrders } from "@mobile/features/whatsapp/testing/fake-orders";
import { ok } from "@shared/functional";
import { drainInbox } from "@mobile/features/whatsapp/application/drain-inbox";
import type { InboxEntry } from "@mobile/modules/whatsapp/types";
import { createWhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";

type Handler = (payload: unknown) => void;
const company = "c1";
const lidOf = (n: number) => `${n}@lid`;
const phoneOf = (n: number) => `51${n}@s.whatsapp.net`;

const message = (sequence: number, text = `hi ${sequence}`, accountId = lidOf(1)): InboxEntry => ({
  sequence, kind: "message",
  message: { id: `wa-message:v1:m${sequence}`, accountId, whatsappMessageId: `W${sequence}`, chatId: lidOf(2), direction: "incoming", timestamp: 1000, text },
});
const unresolved = (sequence: number, phone: number, accountId = lidOf(1)): InboxEntry => ({
  sequence, kind: "unresolvedMessage", message: { accountId, phoneId: phoneOf(phone), whatsappMessageId: `U${sequence}`, draft: `wa-draft:v1:u${sequence}` },
});
const mappings = (sequence: number, pairs: [number, number][], accountId = lidOf(1)): InboxEntry => ({
  sequence, kind: "identityMappings", accountId, mappings: pairs.map(([phone, lid]) => ({ phoneId: phoneOf(phone), lid: lidOf(lid) })),
});

const profiles = (sequence: number, chats: [number, string][], accountId = lidOf(1)): InboxEntry => ({
  sequence, kind: "contactProfiles", accountId, profiles: chats.map(([chat, username]) => ({ chatId: lidOf(chat), username })),
});

/** A fake native inbox: entries stay until deleted, exactly like the real one. */
function fakeGateway() {
  let inbox: InboxEntry[] = [];
  const listeners = new Map<string, Set<Handler>>();
  const reads: number[] = [];
  const deletes: (readonly number[])[] = [];
  const completed: string[] = [];
  const gateway = {
    initialize: async () => ok(undefined), connect: async () => ok(undefined), disconnect: async () => ok(undefined), logout: async () => ok(undefined),
    readInbox: async (limit: number) => { reads.push(limit); return ok(inbox.slice(0, limit)); },
    deleteInboxEntries: async (sequences: readonly number[]) => { deletes.push(sequences); inbox = inbox.filter((entry) => !sequences.includes(entry.sequence)); return ok(undefined); },
    // Go's pure function: the draft names the unresolved sequence, the chat is the mapped LID.
    completeMessages: async (items: readonly { draft: string; chatId: string }[]) => ok(items.map(({ draft, chatId }) => {
      completed.push(draft);
      return { id: `wa-message:v1:${draft.slice("wa-draft:v1:".length)}`, accountId: lidOf(1), whatsappMessageId: draft, chatId, direction: "incoming" as const, timestamp: 2000, text: `late ${draft}` };
    })),
    downloadImage: async () => ok({ uri: "file:///x", mimeType: "image/png", size: 1 }), deleteDownloadedImage: async () => ok(undefined),
    addListener: (name: string, listener: Handler) => {
      const set = listeners.get(name) ?? new Set<Handler>();
      set.add(listener);
      listeners.set(name, set);
      return { remove: () => { set.delete(listener); } };
    },
  } as unknown as WhatsAppGateway;
  return {
    gateway, reads, deletes, completed,
    put(entries: InboxEntry[]) { inbox = [...inbox, ...entries]; },
    size: () => inbox.length,
    announce() { listeners.get("inboxChanged")?.forEach((listener) => listener({})); },
  };
}

type Context = Awaited<ReturnType<typeof setup>>;

/** These tests are about the drain, so their links already had their number checked. */
async function startCheckedLink(ctx: Context) {
  const link = await ctx.runtime.links.start(company as never, "u1" as never, new Date(0));
  if (!link.success) throw new Error("not linked");
  await ctx.runtime.links.markNumberChecked(link.data.id, new Date(0));
}

async function linkCheckedAccount(ctx: Context) {
  const link = await ctx.runtime.linkAccount();
  if (!link.success) throw new Error("not linked");
  await ctx.runtime.links.markNumberChecked(link.data.id, new Date(0));
}

async function setup() {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const fake = fakeGateway();
  let ids = 0;
  const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders,
    database, gateway: fake.gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => new Date(5000), random: () => 0.5,
    schedule: (_ms, run) => { const handle = setTimeout(run, 0); return () => clearTimeout(handle); },
    onForeground: () => undefined,
    // Sync waits forever on its first request: this file is about the drain.
    request: () => new Promise(() => undefined),
  });
  runtime.setIdentity({ companyId: company, userId: "u1" });
  const count = async (sql: string) => (await database.getFirstAsync<{ n: number }>(sql, []))?.n;
  const idle = async () => {
    for (let waited = 0; waited < 6000; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (fake.size() === 0) { await new Promise((resolve) => setTimeout(resolve, 10)); return; }
    }
    throw new Error("The inbox never emptied");
  };
  return { database, runtime, fake, count, idle };
}

test("drainInbox stores a redelivered batch as duplicates and deletes it", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  const batch = [message(1), message(2), message(3)];
  ctx.fake.put(batch);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(3);
  // Native redelivers the same entries under new sequences (a crash before the delete, then a second insert).
  ctx.fake.put(batch.map((entry, i) => ({ ...entry, sequence: 10 + i }) as InboxEntry));
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(3);
  expect(ctx.fake.size()).toBe(0);
  ctx.database.close();
});

test("drainInbox claims the active link once and keeps an unknown account's messages as orphans", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  ctx.fake.put([message(1), message(2, "other", lidOf(9)), message(3)]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.runtime.links.active()).toMatchObject({ data: { accountId: lidOf(1) } });
  expect(await ctx.database.getAllAsync("SELECT id, link_id IS NOT NULL AS linked FROM whatsapp_messages ORDER BY arrival_seq", [])).toEqual([
    { id: "wa-message:v1:m1", linked: 1 }, { id: "wa-message:v1:m2", linked: 0 }, { id: "wa-message:v1:m3", linked: 1 },
  ]);
  ctx.database.close();
});

test("drainInbox stores a message of an unknown account as orphaned when there is no link", async () => {
  const ctx = await setup();
  ctx.fake.put([message(1)]);
  const result = await drainInbox({
    inbox: ctx.fake.gateway, links: ctx.runtime.links, store: ctx.runtime.store, now: () => new Date(0), wakeSync: () => undefined,
    resolveIdentities: async () => ok({ resolved: 0, dropped: 0, remaining: 0 }),
  });
  expect(result).toMatchObject({ success: true, data: { stored: 1 } });
  expect(await ctx.database.getAllAsync("SELECT sync_state FROM whatsapp_messages", [])).toEqual([{ sync_state: "orphaned" }]);
  ctx.database.close();
});

test("drainInbox keeps an unresolved message and resolves it when its mapping arrives in a later batch", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  ctx.fake.put([message(1), unresolved(2, 7)]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(1);
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_pending_identities")).toBe(1);
  expect(ctx.runtime.reception.status().notice).toBe("IDENTITY_UNAVAILABLE");

  ctx.fake.put([mappings(3, [[7, 70]])]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(2);
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_pending_identities")).toBe(0);
  expect(await ctx.database.getFirstAsync("SELECT chat_id, text FROM whatsapp_messages WHERE id = 'wa-message:v1:u2'", [])).toEqual({ chat_id: lidOf(70), text: "late wa-draft:v1:u2" });
  expect(ctx.runtime.reception.status().notice).toBeNull();
  ctx.database.close();
});

test("drainInbox resolves an unresolved message whose mapping was drained earlier", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  ctx.fake.put([message(1), mappings(2, [[7, 70]])]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_identity_mappings")).toBe(1);
  ctx.fake.put([unresolved(3, 7)]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(2);
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_pending_identities")).toBe(0);
  ctx.database.close();
});

test("a pending identity without a mapping survives a restart of reception and resolves at start once its mapping is stored", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  ctx.fake.put([message(1), unresolved(2, 7)]);
  ctx.fake.announce();
  await ctx.idle();
  // The mapping reached the local table but the process died before resolving (simulated by writing it directly).
  await ctx.database.runAsync("INSERT INTO whatsapp_identity_mappings (account_id, phone_id, chat_id) VALUES (?, ?, ?)", [lidOf(1), phoneOf(7), lidOf(70)]);
  ctx.runtime.reception.stop();
  await ctx.runtime.reception.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_pending_identities")).toBe(0);
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(2);
  ctx.database.close();
});

test("account A unlinked with an unresolved message: the notice stays off for account B and A's pending identity is kept", async () => {
  const ctx = await setup();
  await linkCheckedAccount(ctx);
  ctx.fake.put([message(1), unresolved(2, 7)]);
  ctx.fake.announce();
  await ctx.idle();
  expect(ctx.runtime.reception.status().notice).toBe("IDENTITY_UNAVAILABLE");

  expect(await ctx.runtime.unlinkAccount()).toMatchObject({ success: true });
  expect(ctx.runtime.reception.status().notice).toBeNull();
  await linkCheckedAccount(ctx);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(ctx.runtime.reception.status().notice).toBeNull(); // the new link has no account yet

  ctx.fake.put([message(5, "from B", lidOf(2))]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.runtime.links.active()).toMatchObject({ data: { accountId: lidOf(2) } });
  expect(ctx.runtime.reception.status().notice).toBeNull();
  expect(await ctx.count(`SELECT COUNT(*) AS n FROM whatsapp_pending_identities WHERE account_id = '${lidOf(1)}'`)).toBe(1);
  ctx.database.close();
});

/** 10,000 entries: 9,900 messages, 50 unresolved and 50 mapping entries that resolve 40 of them. */
function bigInbox(): InboxEntry[] {
  const entries: InboxEntry[] = [];
  for (let at = 0; at < 10_000; at += 1) {
    const sequence = at + 1;
    const block = Math.floor(at / 200);
    const offset = at % 200;
    // Unresolved j sits at 200j (j < 20: its mapping comes a batch later) or 200j + 100 (j in 20..39: mapping first).
    const unresolvedAt = block < 20 ? 0 : 100;
    if (offset === unresolvedAt) entries.push(unresolved(sequence, block + 100));
    else if (offset === 100 - unresolvedAt) entries.push(mappings(sequence, [[block + 100, block + 1000]]));
    else entries.push(message(sequence));
  }
  return entries;
}

test("a drain of 10,000 entries with a fake inbox stores each message once and leaves the inbox empty", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  // 10 of the 50 unresolved messages (blocks 40..49) get a mapping for another phone: they stay pending.
  const entries = bigInbox().map((entry) => {
    if (entry.kind !== "identityMappings") return entry;
    const block = Number(entry.mappings[0]?.phoneId.slice(2, 5)) - 100;
    return block >= 40 ? mappings(entry.sequence, [[block + 500, block + 2000]]) : entry;
  });
  expect(entries.filter((entry) => entry.kind === "message")).toHaveLength(9900);
  ctx.fake.put(entries);
  await ctx.runtime.reception.start();
  await ctx.idle();

  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(9940);
  expect(await ctx.count("SELECT COUNT(DISTINCT id) AS n FROM whatsapp_messages")).toBe(9940);
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_pending_identities")).toBe(10);
  expect(ctx.runtime.reception.status().notice).toBe("IDENTITY_UNAVAILABLE");
  expect(ctx.fake.size()).toBe(0);
  expect(ctx.fake.reads.every((limit) => limit === 100)).toBe(true);
  expect(ctx.fake.deletes.every((sequences) => sequences.length <= 100)).toBe(true);
  expect(ctx.fake.deletes.flat()).toHaveLength(10_000);
  ctx.database.close();
}, 60_000);

test("each drain issues one read, one local transaction and one delete whatever waits behind the batch", async () => {
  const measure = async (waiting: number) => {
    const ctx = await setup();
    await startCheckedLink(ctx);
    ctx.fake.put(Array.from({ length: waiting }, (_, i) => message(i + 1)));
      const result = await drainInbox({
      inbox: ctx.fake.gateway, links: ctx.runtime.links, store: ctx.runtime.store, now: () => new Date(0), wakeSync: () => undefined,
      resolveIdentities: async () => ok({ resolved: 0, dropped: 0, remaining: 0 }),
    });
    const statements = ctx.fake.reads.length * 1000 + ctx.fake.deletes.length;
    ctx.database.close();
    return { result, statements };
  };
  const small = await measure(100);
  const large = await measure(10_000);
  expect(small.result).toMatchObject({ success: true, data: { read: 100, stored: 100 } });
  expect(large.result).toMatchObject({ success: true, data: { read: 100, stored: 100 } });
  expect(large.statements).toBe(small.statements); // exactly one readInbox(100) and one deleteInboxEntries
  expect(small.statements).toBe(1001);
});

test("a local transaction failure leaves the fake inbox unchanged and publishes LOCAL_STORAGE_FAILED", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  await ctx.database.execAsync("DROP TABLE whatsapp_identity_mappings");
  ctx.fake.put([message(1), mappings(2, [[7, 70]])]);
  ctx.fake.announce();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(ctx.fake.size()).toBe(2);
  expect(ctx.fake.deletes).toEqual([]);
  expect(ctx.runtime.reception.status().lastError).toEqual({ code: "LOCAL_STORAGE_FAILED", message: "Local storage failed" });
  ctx.database.close();
});

test("drainInbox stores contact profiles in the same transaction as the batch messages", async () => {
  const ctx = await setup();
  await startCheckedLink(ctx);
  await ctx.runtime.reception.start();
  ctx.fake.put([message(1), profiles(2, [[2, "carla.rios"], [3, "otro"]]), profiles(3, [[2, "carla.rios2"]])]);
  ctx.fake.announce();
  await ctx.idle();
  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages")).toBe(1);
  expect(await ctx.database.getAllAsync("SELECT chat_id, username FROM whatsapp_contact_profiles ORDER BY chat_id", []))
    .toEqual([{ chat_id: "2@lid", username: "carla.rios2" }, { chat_id: "3@lid", username: "otro" }]);
  ctx.database.close();
});

test("unlinking keeps every unread message, also after another link is started and cancelled", async () => {
  const ctx = await setup();
  await linkCheckedAccount(ctx);
  ctx.fake.put(Array.from({ length: 150 }, (_, at) => message(at + 1)));
  expect(await ctx.runtime.unlinkAccount()).toMatchObject({ success: true });

  expect(await ctx.runtime.linkAccount()).toMatchObject({ success: true });
  expect(await ctx.runtime.unlinkAccount()).toMatchObject({ success: true });

  expect(await ctx.count("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE link_id = 'link-1'")).toBe(150);
  expect(ctx.fake.size()).toBe(0);
  ctx.database.close();
});
