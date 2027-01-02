import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { resolvedItemSchema, type LiveResolution, type PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { SavedPending } from "@core/src/features/orders/application/chat-sale";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

function unavailable(event: string, cause: unknown, message: string): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message });
}

function invalid(savedPendingId: string): Result<never, InvalidStoredData> {
  log.error({ event: "invalid_stored_saved_pending", companyId: getCompanyId(), savedPendingId }, "invalid_stored_saved_pending");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored saved pending" });
}

/** Part of the transaction of a sale saved from the chat. */
export async function insertSavedPending(saved: SavedPending): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  if (!resolvedItemSchema.safeParse(saved.item).success) return invalid(saved.id);
  try {
    await prisma.savedPending.create({ data: { companyId, id: saved.id, chatId: saved.chatId, orderId: saved.orderId, pendingId: saved.pendingId,
      item: saved.item as Prisma.InputJsonObject, createdAt: saved.createdAt } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_saved_pending", cause, "Unable to save the resolved pending");
  }
}

/** The order's pendings that a sale resolved, read as added choices: what recognizes a late answer. */
export async function findSavedPendings(chatId: ChatId, orderId: OrderId): Promise<Result<readonly LiveResolution[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.savedPending.findMany({ where: { companyId, chatId, orderId }, orderBy: { createdAt: "asc" },
      select: { id: true, item: true, createdAt: true, repeatedAt: true } });
    const found: LiveResolution[] = [];
    for (const row of rows) {
      const item = resolvedItemSchema.safeParse(row.item);
      if (!z.uuid().safeParse(row.id).success || !item.success) return invalid(row.id);
      found.push({ id: row.id as PendingResolutionId, kind: "added", orderId, item: item.data, createdAt: row.createdAt, repeatedAt: row.repeatedAt, undoneAt: null });
    }
    return ok(found);
  } catch (cause) {
    return unavailable("unable_to_read_saved_pendings", cause, "Unable to read the resolved pendings of the chat");
  }
}

/** Part of the message transaction; an id of a choice writes nothing here. */
export async function markSavedPendingRepeated(id: PendingResolutionId, at: Date): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.savedPending.updateMany({ where: { companyId, id, repeatedAt: null }, data: { repeatedAt: at } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_saved_pending", cause, "Unable to save the resolved pending");
  }
}
