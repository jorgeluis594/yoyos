import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parseDispatchDate, type DispatchDate } from "@shared/dispatch-date";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { takenDataSchema } from "@core/src/features/automatic-replies/infrastructure/taken-data-row";
import { listOptionsSchema, parseStoredContent, takingContentSchema } from "@core/src/features/automatic-replies/infrastructure/taking-content-row";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ReplyWriter } from "@core/src/features/automatic-replies/domain/reply-status";
import type { TakingMessage } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import type { TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ListOption, TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { OwnMessage } from "@core/src/features/automatic-replies/domain/taking/own-message";
import type { OrderTaking, OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { NewTaking, SavedTakingReply, TakingPatch } from "@core/src/features/automatic-replies/application/taking/taking-store";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

async function guarded<T>(event: string, run: () => Promise<Result<T, Failure>>): Promise<Result<T, Failure>> {
  try {
    return await run();
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the order takings" });
  }
}

const takingSelect = { id: true, chatId: true, contactId: true, orderId: true, handoverMessageId: true, handedOverAt: true, data: true, savedDay: true,
  returnedAt: true, finishedAt: true, captureWithoutOrderAt: true, missingNotifiedAt: true, dueAt: true, createdAt: true } as const;
type TakingRow = Prisma.OrderTakingGetPayload<{ select: typeof takingSelect }>;

function takingOfRow(row: TakingRow): Result<OrderTaking, Failure> {
  const data = takenDataSchema.safeParse(row.data);
  const savedDay = row.savedDay === null ? null : parseDispatchDate(row.savedDay.toISOString().slice(0, 10));
  if (!data.success || (savedDay && !savedDay.success)) {
    log.error({ event: "invalid_stored_order_taking", companyId: getCompanyId(), takingId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_order_taking");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored order taking" });
  }
  return ok({ id: row.id as OrderTakingId, chatId: row.chatId as ChatId, contactId: row.contactId as ContactId, orderId: row.orderId as OrderId | null,
    handoverMessageId: row.handoverMessageId as ChatMessageId, handedOverAt: row.handedOverAt, data: data.data, savedDay: savedDay ? savedDay.data as DispatchDate : null,
    returnedAt: row.returnedAt, finishedAt: row.finishedAt, captureWithoutOrderAt: row.captureWithoutOrderAt, missingNotifiedAt: row.missingNotifiedAt, dueAt: row.dueAt, startedAt: row.createdAt });
}

const findTakings = (event: string, where: Prisma.OrderTakingWhereInput): Promise<Result<readonly OrderTaking[], Failure>> => guarded(event, async () => {
  const rows = await prisma.orderTaking.findMany({ where: { ...where, companyId: getCompanyId() }, select: takingSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const takings: OrderTaking[] = [];
  for (const row of rows) {
    const taking = takingOfRow(row);
    if (!taking.success) return taking;
    takings.push(taking.data);
  }
  return ok(takings);
});

/** The takings of the chat that have not ended, oldest first. Needs the company context. */
export const findUnfinishedTakings = (chatId: ChatId) => findTakings("unable_to_find_unfinished_takings", { chatId, finishedAt: null });

/** The taking of an order, ended or not. */
export const findTakingOfOrder = async (orderId: OrderId): Promise<Result<OrderTaking | null, Failure>> => {
  const found = await findTakings("unable_to_find_taking_of_order", { orderId });
  return found.success ? ok(found.data[0] ?? null) : found;
};

export const insertTaking = (taking: NewTaking): Promise<Result<OrderTakingId, Failure>> => guarded("unable_to_insert_taking", async () => {
  const id = randomUUID() as OrderTakingId;
  const data = takenDataSchema.parse(taking.data);
  await prisma.orderTaking.create({ data: { ...taking, data, companyId: getCompanyId(), id }, select: { id: true } });
  return ok(id);
});

export const updateTaking = (id: OrderTakingId, patch: TakingPatch): Promise<Result<void, Failure>> => guarded("unable_to_update_taking", async () => {
  const { data, savedDay, ...facts } = patch;
  await prisma.orderTaking.updateMany({ where: { companyId: getCompanyId(), id },
    data: { ...facts, ...(data ? { data: takenDataSchema.parse(data) } : {}), ...(savedDay ? { savedDay: new Date(`${savedDay}T00:00:00.000Z`) } : {}) } });
  return ok(undefined);
});

/** Marks due `at` the unfinished takings of these orders, and answers their chats. Needs the company context. */
export const markTakingsDue = (orderIds: readonly OrderId[], at: Date): Promise<Result<readonly ChatId[], Failure>> => guarded("unable_to_mark_takings_due", async () => {
  const rows = await prisma.orderTaking.updateManyAndReturn({ where: { companyId: getCompanyId(), orderId: { in: [...orderIds] }, finishedAt: null },
    data: { dueAt: at }, select: { chatId: true } });
  return ok(rows.map((row) => row.chatId as ChatId));
});

/**
 * Every message of the chat Yoyos saved that may come back as a copy: those with an external id and those whose send started after `since`.
 */
export const findOwnMessages = (chatId: ChatId, since: Date): Promise<Result<readonly OwnMessage[], Failure>> => guarded("unable_to_find_own_messages", async () => {
  const rows = await prisma.buyerReply.findMany({ where: { companyId: getCompanyId(), chatId, OR: [{ externalMessageId: { not: null } }, { sendStartedAt: { gte: since } }] },
    select: { externalMessageId: true, text: true, sendStartedAt: true } });
  return ok(rows.map((row) => ({ externalId: row.externalMessageId, text: row.text, sendStartedAt: row.sendStartedAt })));
});

/** Whether the handover of a taking already sent the buyer something: a message whose send started since then. */
export const hasSentSince = (takingId: OrderTakingId, since: Date): Promise<Result<boolean, Failure>> => guarded("unable_to_find_sent_taking_messages", async () => {
  const found = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), takingId, sendStartedAt: { gte: since }, state: { in: ["sent", "in_doubt", "saved"] } }, select: { id: true } });
  return ok(found !== null);
});

/** The messages of takings saved and not settled: at most one per chat. */
export const findSavedTakingReply = (chatId: ChatId): Promise<Result<SavedTakingReply | null, Failure>> => guarded("unable_to_find_saved_taking_reply", async () => {
  const row = await prisma.buyerReply.findFirst({ where: { companyId: getCompanyId(), chatId, state: "saved", purpose: { not: null } }, select: { id: true, takingId: true, sendStartedAt: true } });
  return ok(row ? { id: row.id, takingId: row.takingId as OrderTakingId | null, sendStartedAt: row.sendStartedAt } : null);
});

/** Every taking of the chat, ended or not. */
export const findTakingsOfChat = (chatId: ChatId) => findTakings("unable_to_find_takings_of_chat", { chatId });

/** The saved message of a taking that did not start to leave is cancelled: the seller wrote. */
export const cancelUnstartedMessages = (chatId: ChatId, at: Date): Promise<Result<null, Failure>> => guarded("unable_to_cancel_taking_messages", async () => {
  await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), chatId, state: "saved", sendStartedAt: null, purpose: { not: null } },
    data: { state: "cancelled", reason: "seller_wrote", settledAt: at } });
  return ok(null);
});

/**
 * For a mark that another write of the same row follows in its transaction: PostgreSQL checks the keys of a row written twice, which locks the order,
 * and the order is locked before the taking.
 */
const lockOrderOf = (id: OrderTakingId) => prisma.$queryRaw(Prisma.sql`SELECT o."id" FROM "Order" o
  JOIN "OrderTaking" t ON t."companyId" = o."companyId" AND t."orderId" = o."id"
  WHERE t."companyId" = ${getCompanyId()}::uuid AND t."id" = ${id}::uuid FOR KEY SHARE OF o`);

/** Marks when the taking first sent, or may have sent, something to its buyer. */
export const markFirstSent = (id: OrderTakingId, at: Date): Promise<Result<null, Failure>> => guarded("unable_to_mark_taking_first_sent", async () => {
  await lockOrderOf(id);
  await prisma.orderTaking.updateMany({ where: { companyId: getCompanyId(), id, firstSentAt: null }, data: { firstSentAt: at } });
  return ok(null);
});

export const markPaid = (id: OrderTakingId, at: Date): Promise<Result<null, Failure>> => guarded("unable_to_mark_taking_paid", async () => {
  await lockOrderOf(id);
  await prisma.orderTaking.updateMany({ where: { companyId: getCompanyId(), id, paidAt: null }, data: { paidAt: at } });
  return ok(null);
});

/** Every message of the taking, whatever happened to it, oldest first. */
export const findTakingMessages = (takingId: OrderTakingId): Promise<Result<readonly TakingMessage[], Failure>> => guarded("unable_to_find_taking_messages", async () => {
  const rows = await prisma.buyerReply.findMany({ where: { companyId: getCompanyId(), takingId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, purpose: true, content: true, options: true, state: true, sendStartedAt: true, settledAt: true } });
  const messages: TakingMessage[] = [];
  for (const row of rows) {
    const stored = parseStoredContent(row.purpose, row.content);
    const options = row.options === null ? null : listOptionsSchema.safeParse(row.options);
    if (!stored || stored.purpose === null || (options && !options.success)) {
      log.error({ event: "invalid_stored_taking_message", companyId: getCompanyId(), takingId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_taking_message");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored taking message" });
    }
    messages.push({ id: row.id, purpose: stored.purpose, content: stored.content, options: options ? options.data : null, state: row.state,
      sendStartedAt: row.sendStartedAt, settledAt: row.settledAt });
  }
  return ok(messages);
});

export type TakingReplyWrite = Readonly<{
  id: BuyerReplyId; takingId: OrderTakingId; chatId: ChatId; purpose: TakingPurpose; content: TakingContent; options: readonly ListOption[] | null;
  text: string; writtenBy: ReplyWriter;
}>;

const takingReplyData = ({ content, options, text, writtenBy }: TakingReplyWrite) => ({
  content: takingContentSchema.parse(content) as unknown as Prisma.InputJsonObject,
  options: options ? listOptionsSchema.parse(options) as unknown as Prisma.InputJsonArray : Prisma.DbNull,
  text, writtenBy,
});

/** A new saved message of a taking. False when the chat already has one saved. */
export const saveTakingReply = (reply: TakingReplyWrite): Promise<Result<boolean, Failure>> => guarded("unable_to_save_taking_reply", async () => {
  const created = await prisma.buyerReply.createMany({ data: [{ companyId: getCompanyId(), id: reply.id, takingId: reply.takingId, chatId: reply.chatId,
    purpose: reply.purpose, messageId: null, state: "saved", ...takingReplyData(reply) }], skipDuplicates: true });
  return ok(created.count === 1);
});

/** New content for a saved message of a taking whose send did not start. */
export const rewriteTakingReply = (reply: TakingReplyWrite): Promise<Result<boolean, Failure>> => guarded("unable_to_rewrite_taking_reply", async () => {
  const rewritten = await prisma.buyerReply.updateMany({ where: { companyId: getCompanyId(), id: reply.id, state: "saved", sendStartedAt: null },
    data: takingReplyData(reply) });
  return ok(rewritten.count === 1);
});

/** The chats of up to `limit` due takings, whose due time moves ahead in the same statement. */
export const takeDueTakings = (now: Date, later: Date, limit: number): Promise<Result<readonly ChatId[], Failure>> => guarded("unable_to_take_due_takings", async () => {
  const companyId = getCompanyId();
  const rows = await prisma.$queryRaw<{ chatId: string }[]>`
    WITH chats AS (
      SELECT "chatId" FROM "OrderTaking" WHERE "companyId" = ${companyId}::uuid AND "dueAt" <= ${now} GROUP BY "chatId" ORDER BY min("dueAt") LIMIT ${limit}
    ), due AS (
      SELECT "id", "chatId" FROM "OrderTaking" WHERE "companyId" = ${companyId}::uuid AND "chatId" IN (SELECT "chatId" FROM chats) AND "dueAt" <= ${now}
      FOR UPDATE SKIP LOCKED
    ), moved AS (
      UPDATE "OrderTaking" taking SET "dueAt" = ${later} FROM due
      WHERE taking."companyId" = ${companyId}::uuid AND taking."id" = due."id"
    )
    SELECT "chatId" FROM due`;
  return ok([...new Set(rows.map((row) => row.chatId as ChatId))]);
});
