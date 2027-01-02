import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { resolutionPendingsSchema } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { discountsBeforeSchema } from "@core/src/features/orders/domain/message-discounts";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import { resolvedItemSchema, type LiveResolution, type PendingResolution, type PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { ProductId } from "@core/src/features/products/domain/product";
import { findSavedPendings, markSavedPendingRepeated } from "@core/src/features/orders/infrastructure/saved-pending-repository";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

function unavailable(event: string, cause: unknown, message: string): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message });
}

function invalid(resolutionId: string): Result<never, InvalidStoredData> {
  log.error({ event: "invalid_stored_pending_resolution", companyId: getCompanyId(), resolutionId }, "invalid_stored_pending_resolution");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored pending resolution" });
}

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** Part of the transaction of a seller's choice. */
export async function insertPendingResolution(resolution: PendingResolution): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  const { result } = resolution;
  const before = json(resolution.pendingsBefore);
  const after = json(resolution.pendingsAfter);
  if (!resolutionPendingsSchema.safeParse(before).success || !resolutionPendingsSchema.safeParse(after).success) return invalid(resolution.id);
  if (result.kind === "added" && !resolvedItemSchema.safeParse(result.item).success) return invalid(resolution.id);
  const discounts = result.kind === "added" && result.discountsBefore ? json(result.discountsBefore) : null;
  if (discounts !== null && !discountsBeforeSchema.safeParse(discounts).success) return invalid(resolution.id);
  try {
    await prisma.pendingResolution.create({ data: { companyId, id: resolution.id, chatId: resolution.chatId, messageId: resolution.messageId, pendingId: resolution.pendingId,
      kind: result.kind, orderId: result.orderId, createdOrder: result.kind === "added" && result.createdOrder, item: result.kind === "added" ? json(result.item) : Prisma.DbNull,
      productIds: result.kind === "declined" ? [...result.productIds] : [], pendingsBefore: before, pendingsAfter: after, readyBefore: resolution.readyBefore,
      discountsBefore: discounts ?? Prisma.DbNull, userId: resolution.userId, createdAt: resolution.createdAt, repeatedAt: result.kind === "added" ? result.repeatedAt : null,
      undoneAt: resolution.undoneAt } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_pending_resolution", cause, "Unable to save the choice");
  }
}

const id = z.uuid();
const liveRowSchema = z.strictObject({
  id: id.transform((value) => value as PendingResolutionId), kind: z.enum(["added", "declined"]), orderId: id.transform((value) => value as OrderId).nullable(),
  createdAt: z.date(), item: z.unknown(), productIds: z.array(id.transform((value) => value as ProductId)), repeatedAt: z.date().nullable(),
});

/**
 * The chat's resolutions that are not undone and belong to the open order, or to none and were made after `since`; led by (companyId, chatId, createdAt)
 * and without the pending snapshots. With an open order, what a sale of the chat resolved in it counts as added. Part of the message transaction.
 */
export async function findLiveResolutions(chatId: ChatId, openOrderId: OrderId | null, since: Date): Promise<Result<readonly LiveResolution[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.pendingResolution.findMany({ where: { companyId, chatId, undoneAt: null,
      OR: [...(openOrderId ? [{ orderId: openOrderId }] : []), { orderId: null, createdAt: { gt: since } }] },
      orderBy: { createdAt: "asc" }, select: { id: true, kind: true, orderId: true, createdAt: true, item: true, productIds: true, repeatedAt: true } });
    const resolutions: LiveResolution[] = [];
    for (const row of rows) {
      const parsed = liveRowSchema.safeParse(row);
      if (!parsed.success) return invalid(row.id);
      const { kind, item, productIds, repeatedAt, ...base } = parsed.data;
      if (kind === "declined") { resolutions.push({ ...base, undoneAt: null, kind, productIds }); continue; }
      const added = resolvedItemSchema.safeParse(item);
      if (!added.success) return invalid(row.id);
      resolutions.push({ ...base, undoneAt: null, kind, item: added.data, repeatedAt });
    }
    if (!openOrderId) return ok(resolutions);
    const saved = await findSavedPendings(chatId, openOrderId);
    return saved.success ? ok([...resolutions, ...saved.data].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) : saved;
  } catch (cause) {
    return unavailable("unable_to_read_pending_resolutions", cause, "Unable to read the choices of the chat");
  }
}

const rowSchema = z.strictObject({
  id: id.transform((value) => value as PendingResolutionId), chatId: id.transform((value) => value as ChatId), messageId: id.transform((value) => value as ChatMessageId),
  pendingId: id.transform((value) => value as ChatPendingId), kind: z.enum(["added", "declined"]), orderId: id.transform((value) => value as OrderId).nullable(),
  createdOrder: z.boolean(), item: z.unknown(), productIds: z.array(id.transform((value) => value as ProductId)), pendingsBefore: resolutionPendingsSchema, pendingsAfter: resolutionPendingsSchema,
  readyBefore: z.boolean(), discountsBefore: z.unknown(), userId: z.string().min(1).transform((value) => value as UserId), createdAt: z.date(), repeatedAt: z.date().nullable(), undoneAt: z.date().nullable(),
});
const columns = { id: true, chatId: true, messageId: true, pendingId: true, kind: true, orderId: true, createdOrder: true, item: true, productIds: true, pendingsBefore: true,
  pendingsAfter: true, readyBefore: true, discountsBefore: true, userId: true, createdAt: true, repeatedAt: true, undoneAt: true } as const;

function parseResolution(row: Readonly<{ id: string }>): Result<PendingResolution, InvalidStoredData> {
  const parsed = rowSchema.safeParse(row);
  if (!parsed.success) return invalid(row.id);
  const { kind, orderId, createdOrder, item, productIds, discountsBefore, repeatedAt, ...base } = parsed.data;
  if (kind === "declined") return ok({ ...base, result: { kind, orderId, productIds } });
  const added = resolvedItemSchema.safeParse(item);
  const discounts = discountsBefore === null ? null : discountsBeforeSchema.safeParse(discountsBefore);
  if (!added.success || !orderId || (discounts && !discounts.success)) return invalid(row.id);
  return ok({ ...base, result: { kind, orderId, createdOrder, item: added.data, discountsBefore: discounts?.data ?? null, repeatedAt } });
}

export async function findPendingResolution(resolutionId: PendingResolutionId): Promise<Result<PendingResolution | null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.pendingResolution.findFirst({ where: { companyId, id: resolutionId }, select: columns });
    return row ? parseResolution(row) : ok(null);
  } catch (cause) {
    return unavailable("unable_to_read_pending_resolutions", cause, "Unable to read the choices of the chat");
  }
}

/** The choices of these messages of the chat that are not undone, oldest first. */
export async function findResolutionsOfMessages(chatId: ChatId, messageIds: readonly ChatMessageId[]): Promise<Result<readonly PendingResolution[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.pendingResolution.findMany({ where: { companyId, chatId, messageId: { in: [...messageIds] }, undoneAt: null }, select: columns, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const resolutions: PendingResolution[] = [];
    for (const row of rows) {
      const parsed = parseResolution(row);
      if (!parsed.success) return parsed;
      resolutions.push(parsed.data);
    }
    return ok(resolutions);
  } catch (cause) {
    return unavailable("unable_to_read_pending_resolutions", cause, "Unable to read the choices of the chat");
  }
}

/** The messages among these with a choice that is not undone. */
export async function findResolvedMessageIds(chatIds: readonly ChatId[], messageIds: readonly ChatMessageId[]): Promise<Result<ReadonlySet<ChatMessageId>, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.pendingResolution.findMany({ where: { companyId, chatId: { in: [...chatIds] }, messageId: { in: [...messageIds] }, undoneAt: null }, select: { messageId: true } });
    return ok(new Set(rows.map((row) => row.messageId as ChatMessageId)));
  } catch (cause) {
    return unavailable("unable_to_read_pending_resolutions", cause, "Unable to read the choices of the chat");
  }
}

/** Part of the undo of a choice; a choice already undone is not written again. */
export async function markResolutionUndone(resolutionId: PendingResolutionId, at: Date): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.pendingResolution.updateMany({ where: { companyId, id: resolutionId, undoneAt: null }, data: { undoneAt: at } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_pending_resolution", cause, "Unable to save the choice");
  }
}

/** Part of the message transaction: the buyer's repeat of the added product was taken once. The id is of a choice or of a saved pending. */
export async function markResolutionRepeated(resolutionId: PendingResolutionId, at: Date): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const choice = await prisma.pendingResolution.updateMany({ where: { companyId, id: resolutionId, repeatedAt: null }, data: { repeatedAt: at } });
    return choice.count > 0 ? ok(null) : markSavedPendingRepeated(resolutionId, at);
  } catch (cause) {
    return unavailable("unable_to_save_pending_resolution", cause, "Unable to save the choice");
  }
}
