import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { replyReadingSchema } from "@core/src/features/orders/reply-facts-composition";
import { replyContentSchema } from "@core/src/features/automatic-replies/infrastructure/reply-content-row";
import type { ChatTurn, UnfinishedTurnState, ReplyRecord, ReplyWrite } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import { incomingMessageTime } from "@core/src/features/chats/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, ContactId } from "@core/src/features/orders/domain/order";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

async function guarded<T>(event: string, run: () => Promise<Result<T, Failure>>): Promise<Result<T, Failure>> {
  try {
    return await run();
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the replies" });
  }
}

const invalid = (event: string, chatId: ChatId): Failure => {
  log.error({ event, companyId: getCompanyId(), chatId, errorCode: "INVALID_STORED_DATA" }, event);
  return { code: "INVALID_STORED_DATA", message: "Invalid stored reply data" };
};

/** The turns of the chat that are not closed, in the order they were read. */
export const findChatTurns = (chatId: ChatId): Promise<Result<readonly ChatTurn[], Failure>> => guarded("unable_to_find_chat_turns", async () => {
  const companyId = getCompanyId();
  const rows = await prisma.replyTurn.findMany({ where: { companyId, chatId, state: { not: "closed" } }, orderBy: [{ createdAt: "asc" }, { messageId: "asc" }],
    select: { messageId: true, state: true, reading: true, replyMessageId: true, message: { select: { sentAt: true, receivedAt: true, text: true, caption: true } },
      chat: { select: { contactId: true } } } });
  const turns: ChatTurn[] = [];
  for (const row of rows) {
    const reading = replyReadingSchema.safeParse(row.reading);
    if (!reading.success) return err(invalid("invalid_stored_reply_turn", chatId));
    turns.push({ messageId: row.messageId as ChatMessageId, state: row.state as UnfinishedTurnState, reading: reading.data,
      replyMessageId: row.replyMessageId as ChatMessageId | null, at: incomingMessageTime(row.message), receivedAt: row.message.receivedAt,
      text: row.message.text ?? row.message.caption, contactId: row.chat.contactId as ContactId });
  }
  return ok(turns);
});

const replySelect = { messageId: true, id: true, chatId: true, content: true, text: true, writtenBy: true, state: true, reason: true,
  sendStartedAt: true, sentAt: true, externalMessageId: true, createdAt: true } as const;
type ReplyRow = Prisma.BuyerReplyGetPayload<{ select: typeof replySelect }>;

function statusOf(row: ReplyRow): ReplyStatus | null {
  switch (row.state) {
    case "saved": return { kind: "saved", sendStartedAt: row.sendStartedAt };
    case "sent": return row.sentAt && row.externalMessageId ? { kind: "sent", at: row.sentAt, externalMessageId: row.externalMessageId } : null;
    case "in_doubt": return { kind: "in_doubt" };
    case "not_sent": return row.reason ? { kind: "not_sent", reason: row.reason as Extract<ReplyStatus, { kind: "not_sent" }>["reason"] } : null;
    case "cancelled": return row.reason ? { kind: "cancelled", reason: row.reason as Extract<ReplyStatus, { kind: "cancelled" }>["reason"] } : null;
  }
}

function recordOf(row: ReplyRow): Result<ReplyRecord, Failure> {
  const content = replyContentSchema.safeParse(row.content);
  const status = statusOf(row);
  if (!content.success || !status) return err(invalid("invalid_stored_buyer_reply", row.chatId as ChatId));
  return ok({ id: row.id as BuyerReplyId, messageId: row.messageId as ChatMessageId, chatId: row.chatId as ChatId, content: content.data,
    text: row.text, writtenBy: row.writtenBy, status });
}

const findOne = (event: string, where: Prisma.BuyerReplyWhereInput): Promise<Result<ReplyRecord | null, Failure>> => guarded(event, async () => {
  const row = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), ...where }, select: replySelect });
  return row ? recordOf(row) : ok(null);
});

/** The one reply of the chat waiting to leave, if any. */
export const findSavedReply = (chatId: ChatId) => findOne("unable_to_find_saved_reply", { chatId, state: "saved" });
/** The reply keyed by this message, in any state. */
export const findReplyOfMessage = (messageId: ChatMessageId) => findOne("unable_to_find_reply_of_message", { messageId });
export const findReplyById = (replyId: BuyerReplyId) => findOne("unable_to_find_reply", { id: replyId });

const reasonOf = (status: ReplyStatus) => status.kind === "not_sent" || status.kind === "cancelled" ? status.reason : null;

/** Writes the content and the state of a reply, creating it or reusing the row of its message. */
export const saveReply = (reply: ReplyWrite): Promise<Result<null, Failure>> => guarded("unable_to_save_reply", async () => {
  const companyId = getCompanyId();
  const content = replyContentSchema.safeParse(reply.content);
  if (!content.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid reply content" });
  const data = { orderId: reply.content.complete?.orderId ?? null, content: reply.content as unknown as Prisma.InputJsonObject, text: reply.text,
    writtenBy: reply.writtenBy, state: "saved" as const, reason: null, sendStartedAt: null, sentAt: null, externalMessageId: null, settledAt: null };
  await prisma.buyerReply.upsert({ where: { companyId_messageId: { companyId, messageId: reply.messageId } },
    create: { companyId, messageId: reply.messageId, id: reply.id, chatId: reply.chatId, ...data }, update: data });
  return ok(null);
});

/** `sendStartedAt` is committed before the sender is called, so a job that finds it without a result never calls again. */
export const markSendStarted = (messageId: ChatMessageId, at: Date | null): Promise<Result<null, Failure>> => guarded("unable_to_mark_send_started", async () => {
  await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), messageId, state: "saved" }, data: { sendStartedAt: at } });
  return ok(null);
});

/** Moves a reply from the state it was read in to its result. */
export const settleReply = (messageId: ChatMessageId, from: "saved" | "in_doubt", status: ReplyStatus, at: Date): Promise<Result<boolean, Failure>> => guarded("unable_to_settle_reply", async () => {
  const moved = await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), messageId, state: from }, data: {
    state: status.kind, reason: reasonOf(status), settledAt: at,
    ...(status.kind === "sent" ? { sentAt: status.at, externalMessageId: status.externalMessageId } : {}),
  } });
  return ok(moved.count === 1);
});

export type TurnMove = Readonly<{ state: "open" | "waiting" | "replied" | "closed"; dueAt: Date | null; replyMessageId?: ChatMessageId | null }>;

/** Only unfinished turns move: a closed one never comes back. */
export const moveTurns = (messageIds: readonly ChatMessageId[], move: TurnMove): Promise<Result<null, Failure>> => guarded("unable_to_move_turns", async () => {
  if (messageIds.length === 0) return ok(null);
  await prisma.replyTurn.updateMany({ where: { companyId: getCompanyId(), messageId: { in: [...messageIds] }, state: { not: "closed" } }, data: move });
  return ok(null);
});

/** A turn older than this is past telling about: the republication of a lost notice stays bounded. */
const republishWindowMs = 48 * 3_600_000;

/** Messages of the chat whose decided notice nobody took yet. */
export const findUnclaimedNotices = (chatId: ChatId, now: Date): Promise<Result<readonly ChatMessageId[], Failure>> => guarded("unable_to_find_unclaimed_notices", async () => {
  const companyId = getCompanyId();
  const rows = await prisma.$queryRaw<{ messageId: string }[]>`
    SELECT turn."messageId" FROM "ReplyTurn" turn
    JOIN "ChatMessageOutcome" outcome ON outcome."companyId" = turn."companyId" AND outcome."messageId" = turn."messageId"
    WHERE turn."companyId" = ${companyId}::uuid AND turn."chatId" = ${chatId}::uuid AND turn."createdAt" >= ${new Date(now.getTime() - republishWindowMs)}
      AND outcome."noticeSentAt" IS NULL AND outcome."noticeDecision"->>'kind' IN ('outcomes', 'reply')
    ORDER BY turn."createdAt"`;
  return ok(rows.map((row) => row.messageId as ChatMessageId));
});

/** Ids only: the definer function is the one read without a company. */
export async function listCompaniesWithDueTurns(now: Date): Promise<Result<readonly CompanyId[], Failure>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.automatic_replies_companies_with_due_turns(${now}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_list_companies_with_due_turns", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_list_companies_with_due_turns");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to list the companies with due turns" });
  }
}

/** Moves the due time of up to `limit` chats ahead in one statement and answers them. Needs the company context. */
export const takeDueChats = (now: Date, later: Date, limit: number): Promise<Result<readonly ChatId[], Failure>> => guarded("unable_to_take_due_chats", async () => {
  const companyId = getCompanyId();
  const rows = await prisma.$queryRaw<{ chatId: string }[]>`
    WITH chats AS (
      SELECT "chatId" FROM "ReplyTurn" WHERE "companyId" = ${companyId}::uuid AND "dueAt" <= ${now} GROUP BY "chatId" ORDER BY min("dueAt") LIMIT ${limit}
    ), due AS (
      SELECT "messageId" FROM "ReplyTurn" WHERE "companyId" = ${companyId}::uuid AND "chatId" IN (SELECT "chatId" FROM chats) AND "dueAt" <= ${now}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "ReplyTurn" turn SET "dueAt" = ${later} FROM due WHERE turn."companyId" = ${companyId}::uuid AND turn."messageId" = due."messageId"
    RETURNING turn."chatId"`;
  return ok([...new Set(rows.map((row) => row.chatId as ChatId))]);
});
