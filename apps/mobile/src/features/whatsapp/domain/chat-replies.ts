import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";

/** A reply Yoyos wrote to the buyer, as core tells it. It is kept in memory: there is no local copy. */
export type ChatReply = Readonly<{
  id: string;
  /** Core's id of the buyer message it answers. */
  messageId: string;
  text: string;
  /** When it was sent, or else when it was created. */
  at: Date;
  state: "sending" | "sent" | "not_sent" | "in_doubt";
  /** Only for `not_sent`. */
  reason: "window_closed" | "unknown_time" | "out_of_stock" | "refused" | "disconnected" | "other" | null;
}>;

/**
 * Merges the replies with the shown messages by time: each local message id gets the replies that come right after it, oldest first.
 * `messages` are newest first. A reply never comes before the message it answers, and follows it when their times are equal.
 * A reply to a message that is not shown is left out.
 */
export function placeReplies(messages: readonly StoredMessage[], replies: readonly ChatReply[], coreIds: ReadonlyMap<string, string>): ReadonlyMap<string, readonly ChatReply[]> {
  const placed = new Map<string, ChatReply[]>();
  if (replies.length === 0) return placed;
  const indexOf = new Map(messages.map((message, index) => [message.id as string, index]));
  for (const reply of [...replies].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const localId = coreIds.get(reply.messageId);
    const answered = localId === undefined ? undefined : indexOf.get(localId);
    if (answered === undefined) continue;
    const latest = messages.findIndex((message) => message.sentAt !== null && message.sentAt.getTime() <= reply.at.getTime());
    const anchor = messages[latest < 0 ? answered : Math.min(latest, answered)]!.id as string;
    placed.set(anchor, [...(placed.get(anchor) ?? []), reply]);
  }
  return placed;
}
