import type { MessageStore } from "@mobile/features/whatsapp/application/ports";

export type MessageChanges = Readonly<{
  notify(): void;
  subscribe(listener: () => void): () => void;
}>;

/** Tells the presentation that stored messages changed, so lists can reload without polling. */
export function createMessageChanges(): MessageChanges {
  const listeners = new Set<() => void>();
  return {
    notify() { for (const listener of [...listeners]) listener(); },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/**
 * Notifies after the writes that change what a list shows: a stored batch and a sync outcome.
 * markRetry only reschedules, so it does not change the list or the unsynced counter.
 */
export function withChangeNotifications(store: MessageStore, changes: MessageChanges): MessageStore {
  return {
    ...store,
    // One notification per batch that stored at least one message: the screens refresh once per batch, not per message.
    async saveInboxBatch(batch, placements, now) {
      const result = await store.saveInboxBatch(batch, placements, now);
      if (result.success && result.data.stored > 0) changes.notify();
      return result;
    },
    async saveResolved(resolved, dropped, placements, now) {
      const result = await store.saveResolved(resolved, dropped, placements, now);
      if (result.success && result.data.stored > 0) changes.notify();
      return result;
    },
    async markSynced(id, coreMessageId, at) {
      const result = await store.markSynced(id, coreMessageId, at);
      if (result.success) changes.notify();
      return result;
    },
    // The list and the chat header read the names, so they reload only when core's answer really changed one.
    async saveContactNames(companyId, names, at) {
      const result = await store.saveContactNames(companyId, names, at);
      if (result.success && result.data) changes.notify();
      return result;
    },
    async markRejected(id, code, at) {
      const result = await store.markRejected(id, code, at);
      if (result.success) changes.notify();
      return result;
    },
  };
}
