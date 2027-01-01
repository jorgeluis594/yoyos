import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { Prisma } from "@prisma/client";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { chatPendingsSchema, isRecognized, lastIncomingPhotoSchema, recognizedPendings, type AskId, type ChatPending, type ChatPendingId, type ChatPendings, type LastIncomingPhoto, type PendingAsk } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { findUnrecognizedPendings, findUnrecognizedPendingsForUpdate, saveUnrecognizedPendings } from "@core/src/features/orders/infrastructure/unrecognized-pending-repository";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type StoredRow = Readonly<{ pendings: unknown; readyRemembered: boolean }>;

const none: ChatPendings = { pendings: [], readyRemembered: false };

function parseRow(row: StoredRow | undefined, chatId: ChatId): Result<ChatPendings, InvalidStoredData> {
  if (!row) return ok(none);
  const parsed = chatPendingsSchema.safeParse({ pendings: row.pendings, readyRemembered: row.readyRemembered });
  if (parsed.success) return ok(parsed.data);
  log.error({ event: "invalid_stored_chat_pendings", companyId: getCompanyId(), chatId }, "invalid_stored_chat_pendings");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored chat pendings" });
}

/** What a chat remembers besides its pendings: the photo just sent and when a message last made a request. */
export type ChatMemory = Readonly<{ lastIncomingPhoto: LastIncomingPhoto | null; lastRequestAt: Date | null }>;
export const noChatMemory: ChatMemory = { lastIncomingPhoto: null, lastRequestAt: null };

/** The chat's memory; a chat with no row remembers nothing. Plain read: the message transaction already holds the row's lock through the pendings. */
export async function findChatMemory(chatId: ChatId): Promise<Result<ChatMemory, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.chatPendings.findFirst({ where: { companyId, chatId }, select: { lastIncomingPhoto: true, lastRequestAt: true } });
    if (!row) return ok(noChatMemory);
    const photo = row.lastIncomingPhoto === null ? null : lastIncomingPhotoSchema.safeParse(row.lastIncomingPhoto);
    if (photo && !photo.success) {
      log.error({ event: "invalid_stored_chat_pendings", companyId, chatId }, "invalid_stored_chat_pendings");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored chat photo memory" });
    }
    return ok({ lastIncomingPhoto: photo?.data ?? null, lastRequestAt: row.lastRequestAt });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_chat_pendings", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat memory" });
  }
}

const lastAskSchema = z.strictObject({ id: z.uuid().transform((value) => value as AskId), pendingId: z.uuid().transform((value) => value as ChatPendingId), at: z.iso.datetime().transform((value) => new Date(value)) });

/** The chat's last question that named a product; null when none was saved. */
export async function findChatLastAsk(chatId: ChatId): Promise<Result<PendingAsk | null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.chatPendings.findFirst({ where: { companyId, chatId }, select: { lastAsk: true } });
    if (!row || row.lastAsk === null) return ok(null);
    const parsed = lastAskSchema.safeParse(row.lastAsk);
    if (parsed.success) return ok(parsed.data);
    log.error({ event: "invalid_stored_chat_pendings", companyId, chatId }, "invalid_stored_chat_pendings");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored chat ask" });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_chat_pendings", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat memory" });
  }
}

/** Part of the transaction that saved the asked pending, so the chat's row exists. */
export async function saveChatLastAsk(chatId: ChatId, ask: PendingAsk): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.chatPendings.updateMany({ where: { companyId, chatId }, data: { lastAsk: { id: ask.id, pendingId: ask.pendingId, at: ask.at.toISOString() } } });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_chat_pendings", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save chat pendings" });
  }
}

const joined = (stored: ChatPendings, unrecognized: readonly ChatPending[]): ChatPendings => ({ ...stored, pendings: [...stored.pendings, ...unrecognized] });

/** The chat's pendings, the `ChatPendings` row joined with the unrecognized products; a chat with neither has none. */
export async function findChatPendings(chatId: ChatId): Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.chatPendings.findFirst({ where: { companyId, chatId }, select: { pendings: true, readyRemembered: true } });
    const parsed = parseRow(row ?? undefined, chatId);
    if (!parsed.success) return parsed;
    const unrecognized = await findUnrecognizedPendings(chatId);
    return unrecognized.success ? ok(joined(parsed.data, unrecognized.data)) : unrecognized;
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_chat_pendings", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat pendings" });
  }
}

/** Part of the message transaction: locks the chat's row, if it has one, and then the unrecognized products by id. */
export async function findChatPendingsForUpdate(chatId: ChatId): Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const [row] = await prisma.$queryRaw<StoredRow[]>`SELECT "pendings", "readyRemembered" FROM "ChatPendings"
      WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid FOR UPDATE`;
    const parsed = parseRow(row, chatId);
    if (!parsed.success) return parsed;
    const unrecognized = await findUnrecognizedPendingsForUpdate(chatId);
    return unrecognized.success ? ok(joined(parsed.data, unrecognized.data)) : unrecognized;
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_chat_pendings", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat pendings" });
  }
}

/**
 * Part of the message transaction. Each pending is written in its place: the unrecognized ones in their own table, so the row keeps the shape
 * every core version reads. A set with no pending, no remembered ready and no memory leaves no row. With `memory`, the photo memory and
 * `lastRequestAt` are written with the pendings; without it they stay as they are.
 */
export async function saveChatPendings(chatId: ChatId, set: ChatPendings, memory?: ChatMemory): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  const recognized = recognizedPendings(set.pendings);
  const stored = JSON.parse(JSON.stringify({ ...set, pendings: recognized })) as unknown;
  if (!chatPendingsSchema.safeParse(stored).success) return err({ code: "INVALID_STORED_DATA", message: "Invalid chat pendings" });
  const unrecognized = await saveUnrecognizedPendings(chatId, set.pendings.filter((pending) => !isRecognized(pending)));
  if (!unrecognized.success) return unrecognized;
  try {
    if (recognized.length === 0 && !set.readyRemembered && (memory === undefined || (memory.lastIncomingPhoto === null && memory.lastRequestAt === null))) {
      await prisma.chatPendings.deleteMany({ where: { companyId, chatId } });
      return ok(null);
    }
    const photo = memory === undefined ? {} : { lastIncomingPhoto: memory.lastIncomingPhoto === null ? Prisma.DbNull : JSON.parse(JSON.stringify(memory.lastIncomingPhoto)) as Prisma.InputJsonObject, lastRequestAt: memory.lastRequestAt };
    const data = { pendings: (stored as { pendings: unknown }).pendings as Prisma.InputJsonArray, readyRemembered: set.readyRemembered, ...photo, updatedAt: new Date() };
    await prisma.chatPendings.upsert({ where: { companyId_chatId: { companyId, chatId } }, create: { companyId, chatId, ...data }, update: data });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_chat_pendings", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save chat pendings" });
  }
}

/**
 * Part of the message transaction of a failed message: writes only the chat's last incoming photo, keeping the pendings, the remembered ready and
 * `lastRequestAt`, and creating the row when the chat has none. The chat comes from the message, so a message that does not exist writes nothing.
 */
export async function saveLastIncomingPhotoOfMessageChat(messageId: ChatMessageId, memory: LastIncomingPhoto): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  if (!lastIncomingPhotoSchema.safeParse(JSON.parse(JSON.stringify(memory))).success) return err({ code: "INVALID_STORED_DATA", message: "Invalid last incoming photo" });
  const stored = JSON.stringify(memory);
  try {
    await prisma.$executeRaw`INSERT INTO "ChatPendings" ("companyId", "chatId", "pendings", "readyRemembered", "lastIncomingPhoto", "updatedAt")
      SELECT "companyId", "chatId", '[]'::jsonb, false, ${stored}::jsonb, now() FROM "ChatMessage"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${messageId}::uuid AND "direction" = 'incoming'
      ON CONFLICT ("companyId", "chatId") DO UPDATE SET "lastIncomingPhoto" = EXCLUDED."lastIncomingPhoto", "updatedAt" = EXCLUDED."updatedAt"`;
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_chat_pendings", companyId, chatId: null, messageId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_chat_pendings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save chat pendings" });
  }
}
