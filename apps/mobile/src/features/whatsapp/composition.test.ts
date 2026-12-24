import { fakeOrders } from "@mobile/features/whatsapp/testing/fake-orders";
import { ok } from "@shared/functional";
import { createWhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";

test("a linked account drains, stores, deletes and syncs a message end to end", async () => {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  const listeners: Record<string, (payload: never) => void> = {};
  const deleted: number[][] = [];
  const identity = Buffer.from(JSON.stringify(["1@lid", "2@lid", "W1"])).toString("base64url");
  let waiting = [{ sequence: 7, kind: "message", message: { id: `wa-message:v1:${identity}`, accountId: "1@lid", chatId: "2@lid", whatsappMessageId: "W1", direction: "incoming", text: "hola", timestamp: 1000 } }];
  const gateway = {
    initialize: async () => ok(undefined), connect: async () => ok(undefined), disconnect: async () => ok(undefined), logout: async () => ok(undefined),
    readInbox: async () => ok(waiting),
    deleteInboxEntries: async (sequences: number[]) => { deleted.push(sequences); waiting = []; return ok(undefined); },
    completeMessages: async () => ok([]),
    downloadImage: async () => ok({ uri: "file:///x", mimeType: "image/png", size: 1 }), deleteDownloadedImage: async () => ok(undefined),
    addListener: (name: string, listener: (payload: never) => void) => { listeners[name] = listener; return { remove: () => undefined }; },
  } as unknown as WhatsAppGateway;
  const requests: string[] = [];
  let ids = 0;
  const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders,
    database, gateway, generation: () => 1, newId: () => `link-${++ids}`, now: () => new Date(5000), random: () => 0.5, schedule: () => () => undefined, onForeground: () => undefined,
    request: async (path) => { requests.push(path); return ok({ status: "stored", messageId: "00000000-0000-4000-8000-000000000001", eventId: "00000000-0000-4000-8000-000000000002", receivedAt: "2026-10-10T00:00:00.000Z" }); },
  });

  expect(await runtime.linkAccount()).toMatchObject({ success: false, error: { code: "NO_SESSION" } });
  runtime.setIdentity({ companyId: "c1", userId: "u1" });
  expect(await runtime.linkAccount()).toMatchObject({ success: true });

  (listeners.inboxChanged as (payload: unknown) => void)({});
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(deleted).toEqual([[7]]);
  expect(requests).toEqual(["/api/messages"]);
  expect(await runtime.store.listConversations("c1" as never)).toMatchObject({ data: [{ chatId: "2@lid", unsynced: 0 }] });
  database.close();
});

test("the draft of each chat survives leaving it and is lost on sign-out", () => {
  const gateway = { addListener: () => ({ remove: () => undefined }) } as unknown as WhatsAppGateway;
  const runtime = createWhatsAppRuntime({
    orders: fakeOrders().orders,
    database: openTestDatabase(), gateway, generation: () => 1, newId: () => "id", now: () => new Date(0), random: () => 0.5,
    schedule: () => () => undefined, onForeground: () => undefined, request: async () => ok({}),
  });
  runtime.setIdentity({ companyId: "c1", userId: "u1" });
  const listener = jest.fn();
  const unsubscribe = runtime.drafts.subscribe(listener);
  runtime.drafts.set("1@lid", "Hola Carla");
  runtime.drafts.set("2@lid", "Buenas");
  expect([runtime.drafts.get("1@lid"), runtime.drafts.get("2@lid"), runtime.drafts.get("3@lid")]).toEqual(["Hola Carla", "Buenas", ""]);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  runtime.setIdentity({ companyId: "c1", userId: "u1" });
  expect(runtime.drafts.get("1@lid")).toBe("Hola Carla");
  runtime.setIdentity(null);
  expect(runtime.drafts.get("1@lid")).toBe("");
  expect(listener).toHaveBeenCalledTimes(2);
});
