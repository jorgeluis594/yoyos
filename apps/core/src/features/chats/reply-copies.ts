import { findOwnMessages } from "@core/src/features/automatic-replies/infrastructure/taking-repository";
import { isOwnMessage, ownCopyMinutes } from "@core/src/features/automatic-replies/domain/taking/own-message";
import type { StoredOutgoing } from "@core/src/features/chats/domain/reply-copy";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { ok } from "@shared/functional";

/**
 * Which of these outgoing messages of a chat are copies of a message Yoyos wrote, by the rule `automatic-replies` has. One read for all of
 * them. Wiring only: both ways of storing give it to their use case.
 */
export async function findReplyCopies(chatId: string, rows: readonly StoredOutgoing[]) {
  if (!rows.length) return ok([] as readonly string[]);
  const since = new Date(Math.min(...rows.map((row) => row.receivedAt.getTime())) - ownCopyMinutes * 60_000);
  const own = await findOwnMessages(chatId as ChatId, since);
  if (!own.success) return own;
  return ok(rows.filter((row) => isOwnMessage({ externalId: row.whatsappMessageId, text: row.text, receivedAt: row.receivedAt }, own.data)).map((row) => row.id));
}
