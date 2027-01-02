import { log } from "@core/src/shared/infrastructure/logger";
import { err, ok } from "@shared/functional";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { Result } from "@shared/result";
import type { Chat, ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { randomUUID } from "node:crypto";

function isPersistenceFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError
    || cause instanceof Prisma.PrismaClientUnknownRequestError
    || cause instanceof Prisma.PrismaClientInitializationError;
}

function mapChat(chat: { id: string; contactId: string; createdAt: Date }): Chat {
  return { id: chat.id, contactId: chat.contactId, createdAt: chat.createdAt };
}

/** One message of a chat read for context. Newest first in a result. */
export type RecentChatMessage = Readonly<{
  id: ChatMessageId; direction: "incoming" | "outgoing"; type: "text" | "image"; text: string | null; caption: string | null; sentAt: Date; receivedAt: Date; imageId: string | null; fromHistory: boolean;
}>;
/** The messages strictly before (`anchor`, `messageId`) in (sentAt, id) order, sent at most `windowHours` before the anchor. */
export type RecentChatMessagesQuery = Readonly<{ chatId: string; anchor: Date; messageId: string; limit: number; windowHours: number }>;

const dateOrNull = z.object({ first: z.date().nullable() });
const bucketRow = z.object({ bucket: z.number().int().nonnegative(), count: z.number().int().nonnegative() });

type ChatError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export const chatRepository = {
  async ensureChat(contactId: string): Promise<Result<Chat, ChatError>> {
    try {
      await prisma.$executeRaw`
        INSERT INTO "Chat" ("id", "contactId", "createdAt")
        VALUES (${randomUUID()}::uuid, ${contactId}::uuid, now())
        ON CONFLICT ("companyId", "contactId") DO NOTHING
      `;
      const chat = await prisma.chat.findFirst({ where: { contactId } });
      if (!chat) return err({ code: "INVALID_STORED_DATA", message: "Chat insert was not visible" });
      return ok(mapChat(chat));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_ensure_whatsapp_chat", err: cause }, "unable_to_ensure_whatsapp_chat");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to ensure chat" });
    }
  },

  /**
   * Lowers the chat's `firstIncomingAt` to `at` when it is unset or later, never raising it. One conditional statement: it takes only a
   * `FOR NO KEY UPDATE` row lock, so it does not block the inserts that take `FOR KEY SHARE` on the same chat. Runs in the caller's store transaction.
   */
  async recordIncomingTime(chatId: string, at: Date): Promise<Result<null, ChatError>> {
    try {
      await prisma.$executeRaw`
        UPDATE "Chat" SET "firstIncomingAt" = ${at}::timestamptz
        WHERE "companyId" = ${getCompanyId()}::uuid AND "id" = ${chatId}::uuid AND ("firstIncomingAt" IS NULL OR "firstIncomingAt" > ${at}::timestamptz)
      `;
      return ok(null);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_record_chat_first_incoming", companyId: getCompanyId(), chatId, err: cause }, "unable_to_record_chat_first_incoming");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the first incoming time" });
    }
  },

  /** The earliest chat creation of the company, which is its first stored message; null when it has none. Top-1 on `(companyId, createdAt)`. */
  async firstMessageReceivedAt(): Promise<Result<Date | null, ChatError>> {
    try {
      const rows = await prisma.$queryRaw<unknown[]>`SELECT MIN("createdAt") AS "first" FROM "Chat" WHERE "companyId" = ${getCompanyId()}::uuid`;
      const parsed = z.tuple([dateOrNull]).safeParse(rows);
      return parsed.success ? ok(parsed.data[0].first) : err({ code: "INVALID_STORED_DATA", message: "Invalid first message time" });
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the first message time" });
    }
  },

  /**
   * Per bucket [bounds[i], bounds[i+1]), the chats whose `firstIncomingAt` falls in it, as a dense array of length `bounds.length − 1`.
   * The `WHERE` bounds are separate untyped parameters so the forced RLS policy keeps `(companyId, firstIncomingAt)`; `width_bucket` only labels rows already in range.
   */
  async countNewChatsPerBucket(bounds: readonly Date[]): Promise<Result<readonly number[], ChatError>> {
    const buckets = bounds.length - 1;
    if (buckets < 1) return ok([]);
    const first = bounds[0]!, last = bounds[buckets]!;
    try {
      const rows = await prisma.$queryRaw<unknown[]>`
        SELECT width_bucket("firstIncomingAt", ${[...bounds]}::timestamptz[])::int AS "bucket", count(*)::int AS "count"
        FROM "Chat"
        WHERE "companyId" = ${getCompanyId()}::uuid AND "firstIncomingAt" >= ${first} AND "firstIncomingAt" < ${last}
        GROUP BY 1
      `;
      const parsed = z.array(bucketRow).safeParse(rows);
      if (!parsed.success || parsed.data.some(({ bucket }) => bucket < 1 || bucket > buckets)) return err({ code: "INVALID_STORED_DATA", message: "Invalid new chats count" });
      const counts = Array.from({ length: buckets }, () => 0);
      for (const { bucket, count } of parsed.data) counts[bucket - 1] = count;
      return ok(counts);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to count new chats" });
    }
  },

  /** Whether the seller wrote in the chat after `after` and not after `until`, by the time core received each message. History does not count. */
  async hasOutgoingMessageBetween(chatId: string, after: Date, until: Date): Promise<Result<boolean, ChatError>> {
    const companyId = getCompanyId();
    try {
      const found = await prisma.chatMessage.findFirst({ where: { companyId, chatId, direction: "outgoing", fromHistory: false, receivedAt: { gt: after, lte: until } }, select: { id: true } });
      return ok(found !== null);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_read_chat_messages", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
    }
  },
  /** Whether anybody wrote in the chat after `after` and before `before`, leaving out the message with that external id. */
  async hasMessageBetween(chatId: string, after: Date, before: Date, exceptExternalId: string | null): Promise<Result<boolean, ChatError>> {
    const companyId = getCompanyId();
    try {
      const found = await prisma.chatMessage.findFirst({ where: { companyId, chatId, fromHistory: false, receivedAt: { gt: after, lt: before },
        ...(exceptExternalId ? { externalId: { not: exceptExternalId } } : {}) }, select: { id: true } });
      return ok(found !== null);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_read_chat_messages", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
    }
  },
  /**
   * Among the messages the provider brought: the message itself when the buyer wrote it, else the buyer's last one of that chat at or before it,
   * by the index `(companyId, chatId, sentAt, id)`. Null without one.
   */
  async findBuyerMessageAtOrBefore(messageId: string): Promise<Result<string | null, ChatError>> {
    const companyId = getCompanyId();
    try {
      const message = await prisma.chatMessage.findFirst({ where: { companyId, id: messageId, uploadedByUserId: null },
        select: { chatId: true, direction: true, sentAt: true, receivedAt: true } });
      if (!message) return ok(null);
      if (message.direction === "incoming") return ok(messageId);
      const earlier = await prisma.chatMessage.findFirst({
        where: { companyId, chatId: message.chatId, direction: "incoming", uploadedByUserId: null, sentAt: { lte: message.sentAt ?? message.receivedAt } },
        orderBy: [{ sentAt: "desc" }, { id: "desc" }], select: { id: true } });
      return ok(earlier?.id ?? null);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_read_chat_messages", companyId, messageId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
    }
  },
  /**
   * The latest message of one direction, by the time it counts from: `sentAt`, never later than `receivedAt`, or `receivedAt` without one
   * (`LEAST` skips a null). Ordered by that time, so a phone whose clock is ahead does not hide a later message. History never counts.
   */
  async findLastMessageTime(chatId: string, direction: "incoming" | "outgoing", excludedExternalIds: readonly string[]):
    Promise<Result<Readonly<{ at: Date; sentAt: Date | null }> | null, ChatError>> {
    const companyId = getCompanyId();
    const own = excludedExternalIds.length ? Prisma.sql`AND "externalId" NOT IN (${Prisma.join([...excludedExternalIds])})` : Prisma.empty;
    // A buyer's message Yoyos does not show also renews the 24 hours. Its times carry a zone and those of `ChatMessage` are UTC without one.
    const unshown = direction === "incoming" ? Prisma.sql`UNION ALL (
        SELECT LEAST("sentAt", "receivedAt") AS "at", "sentAt" FROM "UnshownMessage"
        WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid
        ORDER BY LEAST("sentAt", "receivedAt") DESC LIMIT 1)` : Prisma.empty;
    try {
      const rows = await prisma.$queryRaw<{ at: Date; sentAt: Date | null }[]>`
        SELECT * FROM ((SELECT LEAST("sentAt", "receivedAt") AT TIME ZONE 'UTC' AS "at", "sentAt" AT TIME ZONE 'UTC' AS "sentAt" FROM "ChatMessage"
          WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid AND "direction" = ${direction}::"MessageDirection" AND NOT "fromHistory" ${own}
          ORDER BY LEAST("sentAt", "receivedAt") DESC LIMIT 1)
        ${unshown}) AS "latest"
        ORDER BY "at" DESC LIMIT 1`;
      return ok(rows[0] ?? null);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_read_chat_messages", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
    }
  },
  /** The messages written by the store's side since then, as `findLastMessageTime` times them; never imported history. */
  async findOutgoingMessagesSince(chatId: string, since: Date):
    Promise<Result<readonly Readonly<{ externalId: string; text: string | null; at: Date; receivedAt: Date }>[], ChatError>> {
    const companyId = getCompanyId();
    try {
      return ok(await prisma.$queryRaw<{ externalId: string; text: string | null; at: Date; receivedAt: Date }[]>`
        SELECT "externalId", COALESCE("text", "caption") AS "text", LEAST("sentAt", "receivedAt") AS "at", "receivedAt" FROM "ChatMessage"
        WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid AND "direction" = 'outgoing'::"MessageDirection" AND NOT "fromHistory"
          AND LEAST("sentAt", "receivedAt") > ${since}::timestamptz`);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_read_chat_messages", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
    }
  },

  /** The buyer's last message, never one of imported history or uploaded by a user; null without one. */
  async findLastIncomingMessageId(chatId: string): Promise<Result<ChatMessageId | null, ChatError>> {
    const companyId = getCompanyId();
    try {
      const found = await prisma.chatMessage.findFirst({ where: { companyId, chatId, direction: "incoming", fromHistory: false, uploadedByUserId: null },
        orderBy: [{ receivedAt: "desc" }, { id: "desc" }], select: { id: true } });
      return ok(found ? found.id as ChatMessageId : null);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_read_chat_messages", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat messages" });
    }
  },

  /**
   * Reads under the company's RLS. The row comparison and the order match the index `(companyId, chatId, sentAt, id)`;
   * a message without `sentAt` never satisfies the comparison.
   */
  async findRecentChatMessages(query: RecentChatMessagesQuery): Promise<Result<readonly RecentChatMessage[], ChatError>> {
    const since = new Date(query.anchor.getTime() - query.windowHours * 3_600_000);
    try {
      const rows = await prisma.$queryRaw<Array<{ id: string; direction: string; type: string; text: string | null; caption: string | null; sentAt: Date; receivedAt: Date; imageId: string | null; fromHistory: boolean }>>`
        SELECT "id", "direction", "type", "text", "caption", "sentAt", "receivedAt", "imageId", "fromHistory"
        FROM "ChatMessage"
        WHERE "companyId" = ${getCompanyId()}::uuid AND "chatId" = ${query.chatId}::uuid
          AND ("sentAt", "id") < (${query.anchor}::timestamptz, ${query.messageId}::uuid)
          AND "sentAt" >= ${since}::timestamptz
        ORDER BY "sentAt" DESC, "id" DESC
        LIMIT ${query.limit}
      `;
      return ok(rows.map((row) => ({ id: row.id as ChatMessageId, direction: row.direction === "incoming" ? "incoming" : "outgoing",
        type: row.type === "image" ? "image" : "text", text: row.text, caption: row.caption, sentAt: row.sentAt, receivedAt: row.receivedAt, imageId: row.imageId, fromHistory: row.fromHistory })));
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_find_recent_chat_messages", err: cause }, "unable_to_find_recent_chat_messages");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to find recent chat messages" });
    }
  },
};
