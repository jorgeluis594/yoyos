import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { replyReadingSchema } from "@core/src/features/orders/reply-facts-composition";
import { replyContentSchema } from "@core/src/features/automatic-replies/infrastructure/reply-content-row";
import { listOptionsSchema, parseStoredContent } from "@core/src/features/automatic-replies/infrastructure/taking-content-row";
import type { OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ListOption } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { AnswerReply, BuyerLanguageFact, ChatTurn, UnfinishedTurnState, ReplyRecord, ReplyWrite, SavedReplyMark, TurnRef } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import { incomingMessageTime } from "@core/src/features/chats/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";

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

const replySelect = { messageId: true, id: true, chatId: true, takingId: true, purpose: true, content: true, text: true, writtenBy: true, state: true, reason: true,
  sendStartedAt: true, sentAt: true, externalMessageId: true, createdAt: true,
  chat: { select: { contactId: true } } } as const;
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
  const stored = parseStoredContent(row.purpose, row.content);
  const status = statusOf(row);
  const unreadable = () => err(invalid("invalid_stored_buyer_reply", row.chatId as ChatId));
  if (!stored || !status) return unreadable();
  const common = { id: row.id as BuyerReplyId, chatId: row.chatId as ChatId, text: row.text, writtenBy: row.writtenBy, status,
    sendStartedAt: row.sendStartedAt, contactId: row.chat.contactId as ContactId };
  const messageId = row.messageId as ChatMessageId | null;
  if (stored.purpose !== null) return row.takingId ? ok({ ...common, ...stored, messageId, takingId: row.takingId as OrderTakingId }) : unreadable();
  return messageId ? ok({ ...common, ...stored, messageId }) : unreadable();
}

const findOne = (event: string, where: Prisma.BuyerReplyWhereInput): Promise<Result<ReplyRecord | null, Failure>> => guarded(event, async () => {
  const row = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), ...where }, select: replySelect });
  return row ? recordOf(row) : ok(null);
});

/** The chat of a reply, without reading its content. */
export const findReplyChatId = (replyId: BuyerReplyId): Promise<Result<ChatId | null, Failure>> => guarded("unable_to_find_reply_chat", async () => {
  const row = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), id: replyId }, select: { chatId: true } });
  return ok((row?.chatId ?? null) as ChatId | null);
});

/** The one reply of the chat waiting to leave, if any; a message of a taking is not one. */
export const findSavedReply = async (chatId: ChatId): Promise<Result<AnswerReply | null, Failure>> => {
  const found = await findOne("unable_to_find_saved_reply", { chatId, state: "saved", purpose: null });
  return found.success ? ok(found.data?.purpose === null ? found.data : null) : found;
};
/** The message of Yoyos that answers this one, in any state. */
export const findReplyOfMessage = (messageId: ChatMessageId) => findOne("unable_to_find_reply_of_message", { messageId });
export const findReplyById = (replyId: BuyerReplyId) => findOne("unable_to_find_reply", { id: replyId });

/** What the rows of a list of the chat meant, or null when that message is not a list of it. */
export const findListOptions = (chatId: ChatId, replyId: string): Promise<Result<readonly ListOption[] | null, Failure>> => guarded("unable_to_find_list_options", async () => {
  const row = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), id: replyId, chatId, purpose: { not: null } }, select: { options: true } });
  if (!row || row.options === null) return ok(null);
  const parsed = listOptionsSchema.safeParse(row.options);
  return parsed.success ? ok(parsed.data) : err(invalid("invalid_stored_list_options", chatId));
});

const reasonOf = (status: ReplyStatus) => status.kind === "not_sent" || status.kind === "cancelled" ? status.reason : null;

const contentData = (reply: ReplyWrite) => ({ orderId: reply.content.complete?.orderId ?? null, content: reply.content as unknown as Prisma.InputJsonObject,
  text: reply.text, writtenBy: reply.writtenBy });
const invalidContent = () => err<Failure>({ code: "INVALID_STORED_DATA", message: "Invalid reply content" });

/*
 * Every write of a reply names, in its own condition, the state and start mark the caller read or left: when another run changed the row,
 * no row moves and the answer is false. Callers also hold the contact lock.
 */

/** A new saved reply, or the cancelled row of its message reused. False when the message or the chat already has a reply to keep. */
export const saveReply = (reply: ReplyWrite): Promise<Result<boolean, Failure>> => guarded("unable_to_save_reply", async () => {
  const companyId = getCompanyId();
  if (!replyContentSchema.safeParse(reply.content).success) return invalidContent();
  const data = { ...contentData(reply), state: "saved" as const, reason: null, sendStartedAt: null, sentAt: null, externalMessageId: null, settledAt: null };
  const reused = await prisma.buyerReply.updateMany({ where: { companyId, messageId: reply.messageId, purpose: null, state: "cancelled", reason: { not: "switched_off" },
    sendStartedAt: null }, data });
  if (reused.count === 1) return ok(true);
  const created = await prisma.buyerReply.createMany({ data: [{ companyId, messageId: reply.messageId, id: reply.id, chatId: reply.chatId, ...data }], skipDuplicates: true });
  return ok(created.count === 1);
});

/** New content for a saved reply whose send did not start. */
export const rewriteReply = (reply: ReplyWrite): Promise<Result<boolean, Failure>> => guarded("unable_to_rewrite_reply", async () => {
  if (!replyContentSchema.safeParse(reply.content).success) return invalidContent();
  const rewritten = await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), id: reply.id, state: "saved", sendStartedAt: null },
    data: contentData(reply) });
  return ok(rewritten.count === 1);
});

/**
 * Claims the send (`null` to a time) or releases it (that time to `null`). The claim is committed before the sender is called, so a job
 * that finds it without a result never calls again.
 */
export const markSendStarted = (replyId: BuyerReplyId, from: Date | null, to: Date | null): Promise<Result<boolean, Failure>> => guarded("unable_to_mark_send_started", async () => {
  const marked = await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), id: replyId, state: "saved", sendStartedAt: from }, data: { sendStartedAt: to } });
  return ok(marked.count === 1);
});

export type ReplyExpectation = Readonly<{ state: "saved" | "in_doubt"; sendStartedAt: Date | null }>;

/** Moves a reply from the state and start mark it was expected in to its result. */
export const settleReply = (replyId: BuyerReplyId, from: ReplyExpectation, status: ReplyStatus, at: Date): Promise<Result<boolean, Failure>> => guarded("unable_to_settle_reply", async () => {
  const moved = await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), id: replyId, state: from.state, sendStartedAt: from.sendStartedAt }, data: {
    state: status.kind, reason: reasonOf(status), settledAt: at,
    ...(status.kind === "sent" ? { sentAt: status.at, externalMessageId: status.externalMessageId } : {}),
  } });
  return ok(moved.count === 1);
});

const savedMark = (chatId: ChatId, only: Readonly<{ purpose?: null }>) => guarded<SavedReplyMark | null>("unable_to_find_saved_reply_mark", async () => {
  const row = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), chatId, state: "saved", ...only },
    select: { id: true, orderId: true, sendStartedAt: true, chat: { select: { contactId: true } } } });
  return ok(row && { id: row.id as BuyerReplyId, orderId: row.orderId as OrderId | null,
    sendStartedAt: row.sendStartedAt, contactId: row.chat.contactId as ContactId });
});

/** The saved reply of the chat without reading its content, so a chat can be given up even when the content cannot be read. */
export const findSavedReplyMark = (chatId: ChatId) => savedMark(chatId, {});

/** The same, never a message of a taking: those are delivered or ended by their own rules. */
export const findSavedAnswerMark = (chatId: ChatId) => savedMark(chatId, { purpose: null });

/** The unfinished turns of the chat without their readings, in the order they were read. */
export const findOpenTurnRefs = (chatId: ChatId): Promise<Result<readonly TurnRef[], Failure>> => guarded("unable_to_find_open_turns", async () => {
  const rows = await prisma.replyTurn.findMany({ where: { companyId: getCompanyId(), chatId, state: { not: "closed" } },
    orderBy: [{ createdAt: "asc" }, { messageId: "asc" }], select: { messageId: true, chat: { select: { contactId: true } } } });
  return ok(rows.map((row) => ({ messageId: row.messageId as ChatMessageId, contactId: row.chat.contactId as ContactId })));
});

/** The language of the buyer's latest message the reading could tell it from, answered or not. */
export const findLastBuyerLanguage = (chatId: ChatId): Promise<Result<BuyerLanguageFact | null, Failure>> => guarded("unable_to_find_buyer_language", async () => {
  const rows = await prisma.$queryRaw<{ reading: unknown }[]>`
    SELECT "reading" FROM "ReplyTurn" WHERE "companyId" = ${getCompanyId()}::uuid AND "chatId" = ${chatId}::uuid AND jsonb_typeof("reading"->'facts') = 'object'
    ORDER BY "createdAt" DESC, "messageId" DESC LIMIT 1`;
  const reading = replyReadingSchema.safeParse(rows[0]?.reading);
  if (!reading.success || typeof reading.data.facts !== "object" || !reading.data.facts) return ok(null);
  return ok({ language: reading.data.facts.language, otherLanguage: reading.data.facts.otherLanguage });
});

export type TurnMove = Readonly<{ state: "open" | "waiting" | "replied" | "closed"; dueAt: Date | null; replyMessageId?: ChatMessageId | null }>;

/** The newest message of the chat with a turn, received since then, closed or not. */
export const findLastTurn = (chatId: ChatId, since: Date): Promise<Result<Readonly<{ messageId: ChatMessageId; reading: ChatTurn["reading"] }> | null, Failure>> =>
  guarded("unable_to_find_last_turn", async () => {
    const row = await prisma.replyTurn.findFirst({ where: { companyId: getCompanyId(), chatId, message: { receivedAt: { gt: since } } },
      orderBy: [{ createdAt: "desc" }, { messageId: "desc" }], select: { messageId: true, reading: true } });
    if (!row) return ok(null);
    const reading = replyReadingSchema.safeParse(row.reading);
    return reading.success ? ok({ messageId: row.messageId as ChatMessageId, reading: reading.data }) : err(invalid("invalid_stored_reply_turn", chatId));
  });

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
    -- A phone message no session registered can never be claimed; one the provider brought goes to everyone who attends.
    JOIN "ChatMessage" message ON message."companyId" = turn."companyId" AND message."id" = turn."messageId"
      AND (message."registeredBySessionId" IS NOT NULL OR message."uploadedByUserId" IS NULL)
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

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The message a status of the provider is about: by the reference sent with it, or else by the provider's identifier. */
export const findReplyOfStatus = (reference: string | null, externalMessageId: string):
Promise<Result<Readonly<{ reply: ReplyRecord; delivered: boolean }> | null, Failure>> => guarded("unable_to_find_reply_of_status", async () => {
  const select = { ...replySelect, deliveredAt: true, readAt: true } as const;
  const find = (where: Prisma.BuyerReplyWhereInput) => prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), ...where }, select });
  const row = (reference !== null && uuidPattern.test(reference) ? await find({ id: reference }) : null) ?? await find({ externalMessageId });
  if (!row) return ok(null);
  const record = recordOf(row);
  return record.success ? ok({ reply: record.data, delivered: row.deliveredAt !== null || row.readAt !== null }) : record;
});

/** The first time the provider says it reached the phone, or was read. */
export const markReceipt = (replyId: BuyerReplyId, receipt: "delivered" | "read", at: Date): Promise<Result<null, Failure>> => guarded("unable_to_mark_receipt", async () => {
  const column = receipt === "delivered" ? "deliveredAt" : "readAt";
  await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), id: replyId, state: "sent", [column]: null }, data: { [column]: at } });
  return ok(null);
});

/** A message the provider reported as never delivered: it was not sent after all. `externalMessageId` stays. */
export const failReply = (replyId: BuyerReplyId, from: "sent" | "in_doubt", reason: "window_closed" | "monthly_limit" | "refused", at: Date):
Promise<Result<Readonly<{ orderId: OrderId | null; messageId: ChatMessageId | null; closing: boolean }> | null, Failure>> => guarded("unable_to_fail_reply", async () => {
  const [row] = await prisma.buyerReply.updateManyAndReturn({ where: { companyId: getCompanyId(), id: replyId, state: from },
    data: { state: "not_sent", reason, sentAt: null, settledAt: at }, select: { orderId: true, messageId: true, purpose: true, takingId: true } });
  if (!row) return ok(null);
  const taking = row.orderId === null && row.takingId
    ? await prisma.orderTaking.findFirst({ where: { companyId: getCompanyId(), id: row.takingId }, select: { orderId: true } }) : null;
  return ok({ orderId: (row.orderId ?? taking?.orderId ?? null) as OrderId | null, messageId: row.messageId as ChatMessageId | null, closing: row.purpose === "closing" });
});
