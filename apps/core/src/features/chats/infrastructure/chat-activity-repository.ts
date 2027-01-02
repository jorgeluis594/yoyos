import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatActivity } from "@core/src/features/chats/domain/chat-activity";
import type { UnshownKind } from "@core/src/features/chats/domain/provider-message";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The error may quote a message, so only the event is logged. */
async function guarded<T>(event: string, operation: () => Promise<T>): Promise<Result<T, Failure>> {
  try {
    return ok(await operation());
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE" }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist the chat" });
  }
}

/** Runs in the transaction that stores the items, and takes only the `Chat` row. */
export const recordChatActivity = (chatId: string, activity: ChatActivity) => guarded("unable_to_record_chat_activity", async () => {
  await prisma.$executeRaw`
    UPDATE "Chat" SET "lastActivityAt" = GREATEST("lastActivityAt", ${activity.at}::timestamptz),
      "unreadCount" = CASE WHEN ${activity.readAt}::timestamptz IS NULL THEN "unreadCount" + ${activity.unread} ELSE ${activity.unread} END,
      "readAt" = GREATEST("readAt", ${activity.readAt}::timestamptz)
    WHERE "companyId" = ${getCompanyId()}::uuid AND "id" = ${chatId}::uuid`;
  return null;
});

export const markCopiesOfReply = (messageIds: readonly string[]) => guarded("unable_to_mark_copies_of_reply", async () => {
  await prisma.chatMessage.updateMany({ where: { companyId: getCompanyId(), id: { in: [...messageIds] } }, data: { copyOfReply: true } });
  return null;
});

export type UnshownToStore = Readonly<{ externalMessageId: string; kind: UnshownKind; sentAt: Date; receivedAt: Date }>;

/** Each is inserted once; the answer holds only the ones stored now. */
export const insertUnshownMessages = (chatId: string, messages: readonly UnshownToStore[]) => guarded("unable_to_store_unshown_messages", async () => {
  if (!messages.length) return [];
  const inserted = await prisma.unshownMessage.createManyAndReturn({ skipDuplicates: true, select: { externalMessageId: true },
    data: messages.map((message) => ({ id: randomUUID(), companyId: getCompanyId(), chatId, ...message })) });
  const stored = new Set(inserted.map((row) => row.externalMessageId));
  return messages.filter((message) => stored.has(message.externalMessageId));
});

/**
 * `FOR NO KEY UPDATE`: serializes the read marks and the activity of a chat without blocking the inserts that reference it.
 * Needs the caller's transaction.
 */
export const lockChat = (chatId: string) => guarded("unable_to_lock_chat", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`SELECT 1 FROM "Chat" WHERE "companyId" = ${getCompanyId()}::uuid AND "id" = ${chatId}::uuid FOR NO KEY UPDATE`;
  return rows.length > 0;
});

/** The latest reception among the buyer's messages, shown or not; imported history is not one. */
export const findLatestReception = (chatId: string) => guarded("unable_to_find_latest_reception", async () => {
  const companyId = getCompanyId();
  const [row] = await prisma.$queryRaw<{ at: Date | null }[]>`
    SELECT GREATEST(
      (SELECT max("receivedAt") AT TIME ZONE 'UTC' FROM "ChatMessage"
        WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid AND "direction" = 'incoming' AND NOT "fromHistory"),
      (SELECT max("receivedAt") FROM "UnshownMessage" WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid)) AS "at"`;
  return row?.at ?? null;
});

export const saveReadMark = (chatId: string, upTo: Date) => guarded("unable_to_save_read_mark", async () => {
  const companyId = getCompanyId();
  const mark = Prisma.sql`GREATEST(c."readAt", ${upTo}::timestamptz)`;
  await prisma.$executeRaw`
    UPDATE "Chat" c SET "readAt" = ${mark}, "unreadCount" =
      (SELECT count(*) FROM "ChatMessage" m WHERE m."companyId" = c."companyId" AND m."chatId" = c."id" AND m."direction" = 'incoming'
        AND NOT m."fromHistory" AND m."receivedAt" > (${mark} AT TIME ZONE 'UTC'))
      + (SELECT count(*) FROM "UnshownMessage" u WHERE u."companyId" = c."companyId" AND u."chatId" = c."id" AND u."receivedAt" > ${mark})
    WHERE c."companyId" = ${companyId}::uuid AND c."id" = ${chatId}::uuid`;
  return null;
});
