import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isFeatureOn, automaticRepliesFeature } from "@core/src/features/business-features/composition";
import { parseStoredContent } from "@core/src/features/automatic-replies/infrastructure/taking-content-row";
import type { StoredReply } from "@core/src/features/automatic-replies/application/find-chat-replies";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { FindAskedByYoyos } from "@core/src/features/orders/application/asked-by-yoyos";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

const unavailable = (event: string, cause: unknown): Failure => {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the replies" };
};

type ReplyRow = Readonly<{ state: "saved" | "sent" | "not_sent" | "in_doubt" | "cancelled"; reason: string | null;
  sendStartedAt: Date | null; sentAt: Date | null; externalMessageId: string | null }>;

/** Null when the columns do not fit the state; the table's checks make that a bug. */
function statusOf({ state, reason, sendStartedAt, sentAt, externalMessageId }: ReplyRow): ReplyStatus | null {
  switch (state) {
    case "saved": return { kind: "saved", sendStartedAt };
    case "sent": return sentAt && externalMessageId ? { kind: "sent", at: sentAt, externalMessageId } : null;
    case "in_doubt": return { kind: "in_doubt" };
    case "not_sent": return reason ? { kind: "not_sent", reason: reason as Extract<ReplyStatus, { kind: "not_sent" }>["reason"] } : null;
    case "cancelled": return reason ? { kind: "cancelled", reason: reason as Extract<ReplyStatus, { kind: "cancelled" }>["reason"] } : null;
  }
}

/** Needs the company context. */
export async function findReplies(messageIds: readonly ChatMessageId[]): Promise<Result<readonly StoredReply[], Failure>> {
  try {
    const rows = await prisma.buyerReply.findMany({ where: { companyId: getCompanyId(), messageId: { in: [...messageIds] } },
      select: { id: true, messageId: true, text: true, createdAt: true, state: true, reason: true, sendStartedAt: true, sentAt: true, externalMessageId: true },
      orderBy: [{ createdAt: "asc" }, { messageId: "asc" }] });
    const replies: StoredReply[] = [];
    for (const row of rows) {
      const status = statusOf(row);
      if (!status) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored reply" });
      replies.push({ id: row.id, messageId: row.messageId as ChatMessageId, text: row.text, createdAt: row.createdAt, status });
    }
    return ok(replies);
  } catch (cause) {
    return err(unavailable("unable_to_load_chat_replies", cause));
  }
}

/**
 * Per chat, the pending asked by the last sent reply while no buyer message reached core after it, in one query for all the chats.
 * With the feature off it reads only the feature. Needs the company context.
 */
export const findAskedByYoyos: FindAskedByYoyos = async (chatIds) => {
  const none = new Map<ChatId, ChatPendingId>();
  if (chatIds.length === 0) return ok(none);
  const companyId = getCompanyId();
  const feature = await isFeatureOn(companyId as Parameters<typeof isFeatureOn>[0], automaticRepliesFeature);
  if (!feature.success) return feature;
  if (!feature.data) return ok(none);
  try {
    const rows = await prisma.$queryRaw<{ chatId: ChatId; purpose: string | null; content: unknown }[]>(Prisma.sql`
      SELECT reply."chatId", reply."purpose", reply."content" FROM (
        SELECT DISTINCT ON ("chatId") "companyId", "chatId", "purpose", "content", "sentAt" FROM "BuyerReply"
        WHERE "companyId" = ${companyId}::uuid AND "chatId" IN (${Prisma.join(chatIds.map((id) => Prisma.sql`${id}::uuid`))}) AND "state" = 'sent'
        ORDER BY "chatId", "sentAt" DESC
      ) reply
      WHERE NOT EXISTS (SELECT 1 FROM "ChatMessage" message WHERE message."companyId" = reply."companyId" AND message."chatId" = reply."chatId"
        AND message."direction" = 'incoming' AND NOT message."fromHistory" AND message."receivedAt" > (reply."sentAt" AT TIME ZONE 'UTC'))`);
    for (const row of rows) {
      const stored = parseStoredContent(row.purpose, row.content);
      // One bad stored reply leaves its chat without the mark, never the other chats without theirs.
      if (!stored) log.error({ event: "invalid_stored_buyer_reply", companyId, chatId: row.chatId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_buyer_reply");
      else if (stored.content.question) none.set(row.chatId, stored.content.question.pendingId);
    }
    return ok(none);
  } catch (cause) {
    return err(unavailable("unable_to_load_asked_by_yoyos", cause));
  }
};
