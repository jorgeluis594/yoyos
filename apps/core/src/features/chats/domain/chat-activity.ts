import { incomingMessageTime } from "@core/src/features/chats/domain/mobile-message";

/**
 * How one stored item moves its chat: a `buyer` message counts as unread, one the `store` wrote in WhatsApp reads the chat, and a
 * `past` one (history, or a copy of a stored message) only moves its time.
 */
export type ActivityItem = Readonly<{ kind: "buyer" | "store" | "past"; sentAt: Date | null; receivedAt: Date }>;

export type ChatActivity = Readonly<{
  /** The time of the newest item. */
  at: Date;
  /** Buyer messages to add to the unread count, or the whole count when `readAt` is set. */
  unread: number;
  /** Set when the store wrote: the chat is read up to here. */
  readAt: Date | null;
}>;

/** What a stored row is for its chat; `created` is also a history row that arrives again as new. */
export const activityKind = (row: Readonly<{ direction: "incoming" | "outgoing"; fromHistory: boolean }>, createdAsNew: boolean): ActivityItem["kind"] =>
  row.fromHistory || !createdAsNew ? "past" : row.direction === "incoming" ? "buyer" : "store";

/** The items of one transaction, counted in the order of their reception, whatever the order of the list. Null when there is nothing to record. */
export function chatActivity(items: readonly ActivityItem[]): ChatActivity | null {
  if (!items.length) return null;
  let unread = 0;
  let readAt: Date | null = null;
  for (const item of items.toSorted((left, right) => left.receivedAt.getTime() - right.receivedAt.getTime())) {
    if (item.kind === "buyer") unread += 1;
    else if (item.kind === "store") {
      unread = 0;
      readAt = item.receivedAt;
    }
  }
  return { at: new Date(Math.max(...items.map((item) => incomingMessageTime(item).getTime()))), unread, readAt };
}
