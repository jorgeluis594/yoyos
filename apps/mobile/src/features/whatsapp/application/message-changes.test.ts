import { err, ok } from "@shared/functional";
import { createMessageChanges, withChangeNotifications } from "@mobile/features/whatsapp/application/message-changes";
import type { MessageStore } from "@mobile/features/whatsapp/application/ports";

function setup(overrides: Partial<MessageStore> = {}) {
  const raw = {
    saveInboxBatch: async () => ok({ stored: 1, duplicates: 0, settled: 0, pendingSync: 1, promoted: 0 }),
    saveResolved: async () => ok({ stored: 1, duplicates: 0, settled: 0, pendingSync: 1, promoted: 0 }),
    markSynced: async () => ok(undefined),
    markRetry: async () => ok(undefined),
    markRejected: async () => ok(undefined),
    saveContactNames: async () => ok(true),
    nextRetryAt: async () => ok(null),
    ...overrides,
  } as unknown as MessageStore;
  const changes = createMessageChanges();
  const listener = jest.fn();
  changes.subscribe(listener);
  return { store: withChangeNotifications(raw, changes), listener, changes };
}

test("notifies once per stored batch, resolved message, sync and rejection", async () => {
  const { store, listener } = setup();
  await store.saveInboxBatch({} as never, new Map(), new Date());
  await store.saveResolved([], [], new Map(), new Date());
  await store.markSynced({ id: "m" } as never, "c" as never, new Date());
  await store.markRejected({ id: "m" } as never, "X" as never, new Date());
  expect(listener).toHaveBeenCalledTimes(4);
});

test("does not notify for duplicates, retries or failed writes", async () => {
  const { store, listener } = setup({
    saveInboxBatch: async () => ok({ stored: 0, duplicates: 3, settled: 0, pendingSync: 0, promoted: 0 }),
    saveResolved: async () => ok({ stored: 0, duplicates: 0, settled: 0, pendingSync: 0, promoted: 0 }),
    markSynced: async () => err({ code: "LOCAL_STORAGE_FAILED" as const, message: "x" }),
  });
  await store.saveInboxBatch({} as never, new Map(), new Date());
  await store.saveResolved([], [], new Map(), new Date());
  await store.markRetry({ id: "m" } as never, 1, new Date());
  await store.markSynced({ id: "m" } as never, "c" as never, new Date());
  expect(listener).not.toHaveBeenCalled();
});

test("passes through other store methods and stops notifying after unsubscribe", async () => {
  const { store, changes } = setup();
  expect(await store.nextRetryAt("c" as never, "new", true)).toEqual(ok(null));
  const late = jest.fn();
  changes.subscribe(late)();
  changes.notify();
  expect(late).not.toHaveBeenCalled();
});

test("notifies only when a saved name really changed", async () => {
  const names = [{ accountId: "1@lid" as never, chatId: "2@lid" as never, customerName: "Lucía" }];
  const unchanged = setup({ saveContactNames: async () => ok(false) });
  await unchanged.store.saveContactNames("c" as never, names, new Date());
  expect(unchanged.listener).not.toHaveBeenCalled();
  const changed = setup();
  await changed.store.saveContactNames("c" as never, names, new Date());
  expect(changed.listener).toHaveBeenCalledTimes(1);
});

test("the result of a history upload does not reload the screens", async () => {
  const { store, listener } = setup();
  await store.markSynced({ id: "m", history: true } as never, "c" as never, new Date());
  await store.markRejected({ id: "m", history: true } as never, "INVALID_INPUT", new Date());
  expect(listener).not.toHaveBeenCalled();
});

test("a history message that becomes new reloads the screens", async () => {
  const { store, listener } = setup({ saveInboxBatch: async () => ok({ stored: 0, duplicates: 1, settled: 0, pendingSync: 0, promoted: 1 }) });
  await store.saveInboxBatch({} as never, new Map(), new Date());
  expect(listener).toHaveBeenCalledTimes(1);
});
