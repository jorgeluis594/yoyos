import { fakeOrders } from "@mobile/features/whatsapp/testing/fake-orders";
import { err, ok } from "@shared/functional";
import type { InboxEntry } from "@mobile/modules/whatsapp/types";
import { createWhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, UserId } from "@mobile/features/whatsapp/domain/ids";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";

type Handler = (payload: unknown) => void;

async function setup() {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const calls: string[] = [];
  const listeners = new Map<string, Set<Handler>>();
  const gateway = {
    initialize: async () => { calls.push("initialize"); return ok(undefined); },
    connect: async () => { calls.push("connect"); return ok(undefined); },
    disconnect: async () => { calls.push("disconnect"); return ok(undefined); },
    logout: async () => { calls.push("logout"); return ok(undefined); },
    readInbox: async () => ok([]), deleteInboxEntries: async () => ok(undefined), completeMessages: async () => ok([]),
    downloadImage: async () => ok({ uri: "file:///x", mimeType: "image/png", size: 1 }), deleteDownloadedImage: async () => ok(undefined),
    addListener: (name: string, listener: Handler) => {
      const set = listeners.get(name) ?? new Set<Handler>();
      set.add(listener);
      listeners.set(name, set);
      return { remove: () => { set.delete(listener); } };
    },
  } as unknown as WhatsAppGateway;
  let ids = 0;
  const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders,
    database, gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => new Date(5000), random: () => 0.5, schedule: () => () => undefined, onForeground: () => undefined,
    request: async () => ok({}),
  });
  runtime.setIdentity({ companyId: "c1", userId: "u1" });
  const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));
  const count = (name: string) => calls.filter((call) => call === name).length;
  return { database, runtime, calls, emit, count, listenerCount: (name: string) => listeners.get(name)?.size ?? 0 };
}

test("linking again after unlinking initializes, connects and shows a fresh QR", async () => {
  const ctx = await setup();
  expect(await ctx.runtime.linkAccount()).toMatchObject({ success: true });
  ctx.emit("qr", { value: "qr-1", expiresAt: 100 });
  // A new link shows its QR once the inbox is emptied.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(ctx.runtime.reception.status().qr).toEqual({ value: "qr-1", expiresAt: 100 });

  expect(await ctx.runtime.unlinkAccount()).toEqual({ success: true, data: { remoteLogoutConfirmed: true } });
  expect(ctx.calls).toEqual(["initialize", "connect", "initialize", "logout"]);
  expect(await ctx.runtime.links.active()).toEqual({ success: true, data: null });
  expect(ctx.listenerCount("inboxChanged")).toBe(0);
  expect(ctx.runtime.reception.status().qr).toBeNull();

  expect(await ctx.runtime.linkAccount()).toMatchObject({ success: true });
  expect(ctx.count("initialize")).toBe(3);
  expect(ctx.count("connect")).toBe(2);
  ctx.emit("qr", { value: "qr-2", expiresAt: 200 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(ctx.runtime.reception.status().qr).toEqual({ value: "qr-2", expiresAt: 200 });
  expect(ctx.listenerCount("inboxChanged")).toBe(1);
  ctx.database.close();
});

test("unlinking a link of another company ends it without ever starting reception", async () => {
  const ctx = await setup();
  const other = await ctx.runtime.links.start("c2" as CompanyId, "u2" as UserId, new Date(0));
  expect(other.success).toBe(true);

  expect(await ctx.runtime.unlinkAccount()).toMatchObject({ success: true });
  expect(ctx.calls).toEqual(["initialize", "logout"]);
  expect(await ctx.runtime.links.active()).toEqual({ success: true, data: null });
  expect(await ctx.runtime.links.all()).toMatchObject({ success: true, data: [{ companyId: "c2", endedAt: expect.any(Date) }] });

  expect(await ctx.runtime.linkAccount()).toMatchObject({ success: true });
  expect(ctx.count("connect")).toBe(1);
  ctx.database.close();
});

test.each(["new numbers", "numbers linked before"] as const)("after a rejected number whose emptying failed, nothing of it is stored under the next one (%s)", async (kind) => {
  const a = "1@lid", b = "3@lid";
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const listeners = new Map<string, Set<Handler>>();
  let inbox: InboxEntry[] = [];
  let failEmptying = false;
  const gateway = {
    initialize: async () => ok(undefined), connect: async () => ok(undefined), disconnect: async () => ok(undefined), logout: async () => ok(undefined),
    readInbox: async (limit: number) => ok(inbox.slice(0, limit)),
    deleteInboxEntries: async (sequences: readonly number[]) => {
      if (failEmptying) return err({ code: "NATIVE_CALL_FAILED" as const, message: "x" });
      inbox = inbox.filter((entry) => !sequences.includes(entry.sequence));
      return ok(undefined);
    },
    addListener: (name: string, listener: Handler) => {
      const set = listeners.get(name) ?? new Set<Handler>();
      set.add(listener);
      listeners.set(name, set);
      return { remove: () => { set.delete(listener); } };
    },
  } as unknown as WhatsAppGateway;
  let ids = 0;
  let answer = "free";
  const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders, database, gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => new Date(5000), random: () => 0.5,
    schedule: () => () => undefined, onForeground: () => undefined,
    // Only the number report is answered: this test is about what stays in the phone.
    request: (path) => path.endsWith("/linked-number") ? Promise.resolve(ok({ version: 1, result: answer })) : new Promise(() => undefined),
  });
  runtime.setIdentity({ companyId: "c1", userId: "u1" });
  runtime.setOfficialAllowed(true);
  const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const connect = async (accountId: string) => { emit("connectionChanged", { state: "connected", accountId, phoneNumber: "+51987654321" }); await settle(); };
  const message = (sequence: number, accountId: string): InboxEntry => ({
    sequence, kind: "message",
    message: { id: `wa-message:v1:m${sequence}`, accountId, whatsappMessageId: `W${sequence}`, chatId: "2@lid", direction: "incoming", timestamp: 1000, text: "hi" },
  });
  if (kind === "numbers linked before") {
    for (const [sequence, accountId] of [[1, a], [2, b]] as const) {
      await runtime.linkAccount();
      await connect(accountId);
      inbox = [message(sequence, accountId)];
      emit("inboxChanged", {});
      await settle();
      await runtime.unlinkAccount();
    }
  }

  await runtime.linkAccount();
  inbox = [message(10, a)];
  answer = "connected_elsewhere";
  failEmptying = true;
  await connect(a);
  expect(await runtime.links.active()).toMatchObject({ data: { numberCheckedAt: null } });

  failEmptying = false;
  answer = "free";
  await runtime.reception.start();
  emit("qr", { value: "qr", expiresAt: 100 });
  await settle();
  expect(runtime.reception.status().qr).not.toBeNull();
  inbox = [...inbox, message(11, b)];
  await connect(b);

  // A number linked before keeps using its own link; a new one claims the link just scanned.
  const linkId = kind === "new numbers" ? "link-1" : "link-2";
  expect(await database.getAllAsync("SELECT id, link_id FROM whatsapp_messages WHERE id IN ('wa-message:v1:m10', 'wa-message:v1:m11')", []))
    .toEqual([{ id: "wa-message:v1:m11", link_id: linkId }]);
  database.close();
});

test.each(["a manual unlink", "a rejected number"] as const)("a return to the foreground during the logout does not leave the next link unchecked (%s)", async (kind) => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const listeners = new Map<string, Set<Handler>>();
  let inbox: InboxEntry[] = [];
  let returnToApp: (() => Promise<unknown>) | null = null;
  const gateway = {
    initialize: async () => ok(undefined), connect: async () => ok(undefined), disconnect: async () => ok(undefined),
    logout: async () => { await returnToApp?.(); returnToApp = null; return ok(undefined); },
    readInbox: async (limit: number) => ok(inbox.slice(0, limit)),
    deleteInboxEntries: async (sequences: readonly number[]) => { inbox = inbox.filter((entry) => !sequences.includes(entry.sequence)); return ok(undefined); },
    addListener: (name: string, listener: Handler) => {
      const set = listeners.get(name) ?? new Set<Handler>();
      set.add(listener);
      listeners.set(name, set);
      return { remove: () => { set.delete(listener); } };
    },
  } as unknown as WhatsAppGateway;
  let ids = 0;
  let answer = kind === "a rejected number" ? "connected_elsewhere" : "free";
  const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders, database, gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => new Date(5000), random: () => 0.5,
    schedule: () => () => undefined, onForeground: () => undefined,
    request: (path) => path.endsWith("/linked-number") ? Promise.resolve(ok({ version: 1, result: answer })) : new Promise(() => undefined),
  });
  runtime.setIdentity({ companyId: "c1", userId: "u1" });
  runtime.setOfficialAllowed(true);
  const emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const connect = async (accountId: string) => { emit("connectionChanged", { state: "connected", accountId, phoneNumber: "+51987654321" }); await settle(); };

  await runtime.linkAccount();
  returnToApp = () => runtime.reception.signedIn();
  await connect("1@lid");
  if (kind === "a manual unlink") await runtime.unlinkAccount();
  expect(await runtime.links.active()).toEqual({ success: true, data: null });

  answer = "free";
  await runtime.linkAccount();
  inbox = [{
    sequence: 1, kind: "message",
    message: { id: "wa-message:v1:m1", accountId: "3@lid", whatsappMessageId: "W1", chatId: "2@lid", direction: "incoming", timestamp: 1000, text: "hi" },
  }];
  await connect("3@lid");

  expect(await runtime.links.active()).toMatchObject({ data: { id: "link-2", numberCheckedAt: new Date(5000) } });
  expect(await database.getAllAsync("SELECT id, link_id FROM whatsapp_messages", [])).toEqual([{ id: "wa-message:v1:m1", link_id: "link-2" }]);
  expect(inbox).toEqual([]);
  expect(listeners.get("inboxChanged")?.size).toBe(1);
  database.close();
});
