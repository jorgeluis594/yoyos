import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { AskId, ChatPending, ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import { findDocumentClosedOrderIds } from "@core/src/features/orders/infrastructure/order-closing-repository";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

const id = z.uuid();
const rowSchema = z.strictObject({
  id: id.transform((value) => value as ChatPendingId), messageId: id.transform((value) => value as ChatMessageId), source: z.enum(["photo", "text"]),
  quantity: z.number().int().min(1).max(9999).transform((value) => value as PositiveInteger), orderId: id.transform((value) => value as OrderId).nullable(), attachedAt: z.date().nullable(),
  lastChangedAt: z.date(), createdAt: z.date(), askId: id.transform((value) => value as AskId).nullable(), askedAt: z.date().nullable(),
});

const columns = Prisma.sql`id, "messageId", source::text AS source, quantity, "orderId", "attachedAt", "lastChangedAt", "createdAt", "askId", "askedAt"`;

function pendingOf(row: z.infer<typeof rowSchema>): ChatPending {
  return { id: row.id, subject: { kind: "unrecognized", source: row.source, asked: row.askId && row.askedAt ? { id: row.askId, pendingId: row.id, at: row.askedAt } : null },
    known: {}, quantity: row.quantity, price: null, order: row.orderId && row.attachedAt ? { orderId: row.orderId, attachedAt: row.attachedAt } : null,
    lastChangedAt: row.lastChangedAt, sourceMessageId: row.messageId, requestId: row.id, doubt: null, pointSince: row.createdAt, acknowledgedAt: null };
}

function parseRows(rows: readonly unknown[], chatId: ChatId): Result<readonly ChatPending[], InvalidStoredData> {
  const parsed = z.array(rowSchema).safeParse(rows);
  if (parsed.success) return ok(parsed.data.map(pendingOf));
  log.error({ event: "invalid_stored_unrecognized_pending", companyId: getCompanyId(), chatId }, "invalid_stored_unrecognized_pending");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored unrecognized pending" });
}

function unavailable(event: string, chatId: ChatId | null, cause: unknown, message: string): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message });
}

async function read(chatId: ChatId, answered: boolean, lock: boolean): Promise<Result<readonly ChatPending[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  if (lock) requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT ${columns} FROM "UnrecognizedPending"
      WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid AND "answeredByMessageId" IS ${answered ? Prisma.sql`NOT NULL` : Prisma.sql`NULL`}
      ORDER BY id ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
    return parseRows(rows, chatId);
  } catch (cause) {
    return unavailable("unable_to_read_unrecognized_pendings", chatId, cause, "Unable to read chat pendings");
  }
}

/** The chat's unrecognized products still to be resolved. */
export const findUnrecognizedPendings = (chatId: ChatId) => read(chatId, false, false);
/** Part of the message transaction: the same, locking the rows by id. */
export const findUnrecognizedPendingsForUpdate = (chatId: ChatId) => read(chatId, false, true);
/** The ones a later message took the place of, kept while their life lasts. Part of the message transaction. */
export const findAnsweredUnrecognizedForUpdate = (chatId: ChatId) => read(chatId, true, true);

/** The messages among these that left an unrecognized product still to be resolved and not held by a document. */
export async function findUnrecognizedMessageIds(chatIds: readonly ChatId[], messageIds: readonly ChatMessageId[], closing: OrderClosing): Promise<Result<ReadonlySet<ChatMessageId>, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.unrecognizedPending.findMany({ where: { companyId, chatId: { in: [...chatIds] }, messageId: { in: [...messageIds] }, answeredByMessageId: null }, select: { messageId: true, orderId: true } });
    const attached = closing === "dispatch" ? rows.flatMap(({ orderId }) => (orderId ? [orderId as OrderId] : [])) : [];
    const held = attached.length > 0 ? await findDocumentClosedOrderIds(attached) : ok<ReadonlySet<OrderId>>(new Set());
    if (!held.success) return held;
    return ok(new Set(rows.filter(({ orderId }) => !orderId || !held.data.has(orderId as OrderId)).map((row) => row.messageId as ChatMessageId)));
  } catch (cause) {
    return unavailable("unable_to_read_unrecognized_pendings", null, cause, "Unable to read chat pendings");
  }
}

/** Part of the undo of a message: the ones that message took the place of, locked by id. */
export async function findAnsweredUnrecognizedByMessage(chatId: ChatId, messageId: ChatMessageId): Promise<Result<readonly ChatPending[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT ${columns} FROM "UnrecognizedPending"
      WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid AND "answeredByMessageId" = ${messageId}::uuid ORDER BY id FOR UPDATE`;
    return parseRows(rows, chatId);
  } catch (cause) {
    return unavailable("unable_to_read_unrecognized_pendings", chatId, cause, "Unable to read chat pendings");
  }
}

/** Part of the undo of a message: the products are to be resolved again. */
export async function clearUnrecognizedAnswered(chatId: ChatId, ids: readonly ChatPendingId[]): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.unrecognizedPending.updateMany({ where: { companyId, chatId, id: { in: [...ids] } }, data: { answeredByMessageId: null } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_unrecognized_pendings", chatId, cause, "Unable to save chat pendings");
  }
}

/** Part of a transaction: the chat's unresolved unrecognized products become exactly these; the answered ones are not touched. */
export async function saveUnrecognizedPendings(chatId: ChatId, pendings: readonly ChatPending[]): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.unrecognizedPending.deleteMany({ where: { companyId, chatId, answeredByMessageId: null, id: { notIn: pendings.map((pending) => pending.id) } } });
    for (const pending of pendings) {
      if (pending.subject.kind !== "unrecognized") return err({ code: "INVALID_STORED_DATA", message: "Invalid unrecognized pending" });
      const data = { quantity: pending.quantity, orderId: pending.order?.orderId ?? null, attachedAt: pending.order?.attachedAt ?? null, lastChangedAt: pending.lastChangedAt,
        askId: pending.subject.asked?.id ?? null, askedAt: pending.subject.asked?.at ?? null };
      await prisma.unrecognizedPending.upsert({ where: { companyId_id: { companyId, id: pending.id } }, update: data,
        create: { ...data, companyId, id: pending.id, chatId, messageId: pending.sourceMessageId, source: pending.subject.source, createdAt: pending.pointSince } });
    }
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_unrecognized_pendings", chatId, cause, "Unable to save chat pendings");
  }
}

/** Part of the message transaction: the product is no longer to be resolved, and keeps the order it joined so an undo of that message can return it. */
export async function markUnrecognizedAnswered(chatId: ChatId, pending: ChatPending, messageId: ChatMessageId): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.unrecognizedPending.updateMany({ where: { companyId, chatId, id: pending.id, answeredByMessageId: null },
      data: { answeredByMessageId: messageId, orderId: pending.order?.orderId ?? null, attachedAt: pending.order?.attachedAt ?? null } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_unrecognized_pendings", chatId, cause, "Unable to save chat pendings");
  }
}

/** Part of the message transaction: deletes rows whose life ended. */
export async function deleteUnrecognizedPendings(chatId: ChatId, ids: readonly ChatPendingId[]): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.unrecognizedPending.deleteMany({ where: { companyId, chatId, id: { in: [...ids] } } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_unrecognized_pendings", chatId, cause, "Unable to save chat pendings");
  }
}
