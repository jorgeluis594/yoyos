import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parseDispatchDate, type DispatchDate } from "@shared/dispatch-date";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { takenDataSchema } from "@core/src/features/automatic-replies/infrastructure/taken-data-row";
import type { OwnMessage } from "@core/src/features/automatic-replies/domain/taking/own-message";
import type { OrderTaking, OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";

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
  returnedAt: true, finishedAt: true, captureWithoutOrderAt: true, missingNotifiedAt: true } as const;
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
    returnedAt: row.returnedAt, finishedAt: row.finishedAt, captureWithoutOrderAt: row.captureWithoutOrderAt, missingNotifiedAt: row.missingNotifiedAt });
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

export type NewTaking = Readonly<{ chatId: ChatId; contactId: ContactId; orderId: OrderId | null; handoverMessageId: ChatMessageId; handedOverAt: Date; data: TakenData; dueAt: Date }>;

export const insertTaking = (taking: NewTaking): Promise<Result<OrderTakingId, Failure>> => guarded("unable_to_insert_taking", async () => {
  const id = randomUUID() as OrderTakingId;
  const data = takenDataSchema.parse(taking.data);
  await prisma.orderTaking.create({ data: { ...taking, data, companyId: getCompanyId(), id }, select: { id: true } });
  return ok(id);
});

/** Only the named facts are written. A saved day is never taken away: a later saving that names none keeps the stored one. */
export type TakingPatch = Readonly<{
  orderId?: OrderId;
  handoverMessageId?: ChatMessageId;
  handedOverAt?: Date;
  data?: TakenData;
  savedDay?: DispatchDate;
  returnedAt?: Date | null;
  finishedAt?: Date;
  captureWithoutOrderAt?: Date | null;
  dueAt?: Date | null;
}>;

export const updateTaking = (id: OrderTakingId, patch: TakingPatch): Promise<Result<void, Failure>> => guarded("unable_to_update_taking", async () => {
  const { data, savedDay, ...facts } = patch;
  await prisma.orderTaking.updateMany({ where: { companyId: getCompanyId(), id },
    data: { ...facts, ...(data ? { data: takenDataSchema.parse(data) } : {}), ...(savedDay ? { savedDay: new Date(`${savedDay}T00:00:00.000Z`) } : {}) } });
  return ok(undefined);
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

export type SavedTakingReply = Readonly<{ id: string; takingId: OrderTakingId | null; sendStartedAt: Date | null }>;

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
