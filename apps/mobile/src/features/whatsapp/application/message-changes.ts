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
 * Notifies after the writes that change what a list shows: a stored batch, a send and a sync outcome.
 * markRetry only reschedules, so it does not change the list or the unsynced counter. The upload result of a history
 * message changes nothing on screen, and thousands of them would reload the list without pause.
 */
export function withChangeNotifications(store: MessageStore, changes: MessageChanges): MessageStore {
  return {
    ...store,
    // One notification per batch that stored at least one message: the screens refresh once per batch, not per message.
    async saveInboxBatch(batch, placements, now) {
      const result = await store.saveInboxBatch(batch, placements, now);
      if (result.success && result.data.stored + result.data.settled + result.data.promoted > 0) changes.notify();
      return result;
    },
    async saveResolved(resolved, dropped, placements, now) {
      const result = await store.saveResolved(resolved, dropped, placements, now);
      if (result.success && result.data.stored + result.data.promoted > 0) changes.notify();
      return result;
    },
    async insertOutgoing(message, now, link) {
      const result = await store.insertOutgoing(message, now, link);
      if (result.success && result.data) changes.notify();
      return result;
    },
    async startRetry(companyId, id, now, replacement) {
      const result = await store.startRetry(companyId, id, now, replacement);
      if (result.success && result.data === "started") changes.notify();
      return result;
    },
    async finishAttempt(id, outcome) {
      const result = await store.finishAttempt(id, outcome);
      if (result.success && result.data !== null) changes.notify();
      return result;
    },
    async recoverInterrupted(inFlight) {
      const result = await store.recoverInterrupted(inFlight);
      if (result.success && result.data > 0) changes.notify();
      return result;
    },
    async markSynced(sent, coreMessageId, at) {
      const result = await store.markSynced(sent, coreMessageId, at);
      if (result.success && !sent.history) changes.notify();
      return result;
    },
    // The list and the chat header read the names, so they reload only when core's answer really changed one.
    async saveContactNames(companyId, names, at) {
      const result = await store.saveContactNames(companyId, names, at);
      if (result.success && result.data) changes.notify();
      return result;
    },
    async markRejected(sent, code, at) {
      const result = await store.markRejected(sent, code, at);
      if (result.success && !sent.history) changes.notify();
      return result;
    },
  };
}
