import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { pendingsSnapshotSchema, resolutionPendingsSchema, type ChatPending, type StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import { lineSnapshotSchema, type ChangeSeq, type ChangeSourceId, type ChangeVerdict, type MessageChanges, type OrderItemChange, type OrderItemChangeId, type OrderItemChangeKind } from "@core/src/features/orders/domain/message-changes";
import type { CompanyId, OrderId, OrderItemId, UserId } from "@core/src/features/orders/domain/order";
import { doubtReasonSchema } from "@core/src/features/orders/domain/reader/decision";
import type { QuoteId } from "@core/src/features/orders/domain/reader/refs";
import type { MessageRowSource } from "@core/src/features/orders/domain/order-review";
import { discountsBeforeSchema, type DiscountsBefore } from "@core/src/features/orders/domain/message-discounts";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { EditVerdicts } from "@core/src/features/orders/application/apply-items-edit";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** Every JSON column is written only after its strict schema accepts the value. */
function checked<T>(schema: z.ZodType<T>, value: unknown): Prisma.InputJsonValue {
  const stored = json(value);
  schema.parse(stored);
  return stored;
}

type ChangeRow = Readonly<{ id: string; orderId: string; messageId: string; position: number; seq: number; kind: string; before: unknown; after: unknown; decision: string; doubt: unknown;
  quoteId: number | null; supersededById: string | null; reviewId: string | null; verdict: string | null; verdictAt: Date | null; createdAt: Date }>;

/** A stored change whose JSON does not parse is invalid stored data. */
export function parseChangeRow(row: ChangeRow): Result<OrderItemChange, InvalidStoredData> {
  const before = row.before === null ? null : lineSnapshotSchema.safeParse(row.before);
  const after = row.after === null ? null : lineSnapshotSchema.safeParse(row.after);
  const doubt = row.decision === "doubtful" ? doubtReasonSchema.safeParse(row.doubt) : null;
  if ((before && !before.success) || (after && !after.success) || (doubt && !doubt.success) || (row.verdict === null) !== (row.verdictAt === null)) {
    log.error({ event: "invalid_stored_order_item_change", companyId: getCompanyId(), changeId: row.id }, "invalid_stored_order_item_change");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored order item change" });
  }
  return ok({ id: row.id as OrderItemChangeId, orderId: row.orderId as OrderId, messageId: row.messageId as ChangeSourceId, position: row.position, seq: row.seq as ChangeSeq,
    kind: row.kind as OrderItemChangeKind, before: before?.success ? before.data : null, after: after?.success ? after.data : null,
    decision: doubt?.success ? { kind: "doubtful", reason: doubt.data } : { kind: "applied" }, quoteId: row.quoteId as QuoteId | null, supersededBy: row.supersededById as OrderItemChangeId | null,
    reviewId: row.reviewId as OrderItemChange["reviewId"], verdict: row.verdict && row.verdictAt ? { kind: row.verdict as ChangeVerdict, at: row.verdictAt } : null, createdAt: row.createdAt });
}

function parseRows(rows: readonly ChangeRow[]): Result<readonly OrderItemChange[], InvalidStoredData> {
  const changes: OrderItemChange[] = [];
  for (const row of rows) {
    const parsed = parseChangeRow(row);
    if (!parsed.success) return parsed;
    changes.push(parsed.data);
  }
  return ok(changes);
}

function unavailable(event: string, cause: unknown, message: string): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message });
}

const changeData = (companyId: string, change: OrderItemChange) => ({ id: change.id, companyId, orderId: change.orderId, messageId: change.messageId,
  position: change.position, seq: change.seq, kind: change.kind, itemId: (change.after ?? change.before)!.itemId,
  before: change.before ? checked(lineSnapshotSchema, change.before) : Prisma.DbNull, after: change.after ? checked(lineSnapshotSchema, change.after) : Prisma.DbNull,
  decision: change.decision.kind, doubt: change.decision.kind === "doubtful" ? checked(doubtReasonSchema, change.decision.reason) : Prisma.DbNull,
  quoteId: change.quoteId, createdAt: change.createdAt });

/** Part of the message transaction, after the `OrderMessage` row exists: the change rows in one insert, the supersessions in one update and the pendings the message touched. */
export async function saveMessageChanges(changes: MessageChanges): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    if (changes.changes.length > 0) await prisma.orderItemChange.createMany({ data: changes.changes.map((change) => changeData(companyId, change)) });
    if (changes.supersedes.length > 0) {
      await prisma.$executeRaw`UPDATE "OrderItemChange" old SET "supersededById" = n.id
        FROM "OrderItemChange" n
        WHERE old."companyId" = ${companyId}::uuid AND old."orderId" = ${changes.orderId}::uuid AND old.id = ANY(${[...changes.supersedes]}::uuid[])
          AND n."companyId" = old."companyId" AND n."orderId" = old."orderId" AND n."messageId" = ${changes.messageId}::uuid AND n."resolutionId" IS NULL AND n."itemId" = old."itemId"`;
    }
    const pendings = changes.pendingsBefore.length > 0 || changes.pendingsAfter.length > 0;
    if (pendings || changes.discountsBefore) {
      await prisma.orderMessage.update({ where: { companyId_messageId: { companyId, messageId: changes.messageId } },
        data: { ...pendings ? { pendingsBefore: checked(pendingsSnapshotSchema, changes.pendingsBefore), pendingsAfter: checked(pendingsSnapshotSchema, changes.pendingsAfter) } : {},
          ...changes.discountsBefore ? { discountsBefore: checked(discountsBeforeSchema, changes.discountsBefore) } : {} } });
    }
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_message_changes", cause, "Unable to save message changes");
  }
}

/** A change has one source: the choice of a seller that made it, or else the buyer's message. */
const changeColumns = Prisma.sql`id, "orderId", COALESCE("resolutionId", "messageId") AS "messageId", position, seq, kind::text AS kind, before, after, decision::text AS decision, doubt, "quoteId", "supersededById", "reviewId",
  verdict::text AS verdict, "verdictAt", "createdAt"`;

/** The order's changes that no one judged and no message superseded (the partial index), and its highest `seq`. Plain reads: their writers hold the order lock. */
export async function findUnverdictedChanges(orderId: OrderId): Promise<Result<Readonly<{ open: readonly OrderItemChange[]; lastSeq: number }>, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<ChangeRow[]>`SELECT ${changeColumns} FROM "OrderItemChange"
      WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid AND verdict IS NULL AND "supersededById" IS NULL ORDER BY seq`;
    const [last] = await prisma.$queryRaw<Array<{ seq: number }>>`SELECT seq FROM "OrderItemChange" WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid ORDER BY seq DESC LIMIT 1`;
    const parsed = parseRows(rows);
    return parsed.success ? ok({ open: parsed.data, lastSeq: last?.seq ?? 0 }) : parsed;
  } catch (cause) {
    return unavailable("unable_to_read_unverdicted_changes", cause, "Unable to read order changes");
  }
}

function parsePendings(value: unknown, messageId: string): Result<readonly StoredChatPending[], InvalidStoredData> {
  if (value === null || value === undefined) return ok([]);
  const parsed = pendingsSnapshotSchema.safeParse(value);
  if (parsed.success) return ok(parsed.data);
  log.error({ event: "invalid_stored_message_pendings", companyId: getCompanyId(), messageId }, "invalid_stored_message_pendings");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored message pendings" });
}

export function parseDiscountsBefore(value: unknown, messageId: string): Result<DiscountsBefore | null, InvalidStoredData> {
  if (value === null || value === undefined) return ok(null);
  const parsed = discountsBeforeSchema.safeParse(value);
  if (parsed.success) return ok(parsed.data);
  log.error({ event: "invalid_stored_message_discounts", companyId: getCompanyId(), messageId }, "invalid_stored_message_discounts");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored message discounts" });
}

type StoredSource = Readonly<{ at: Date; undoneAt: Date | null; pendingsBefore: unknown; pendingsAfter: unknown; discountsBefore: unknown; readyBefore: boolean | null }>;

function parseSourcePendings(source: StoredSource, sourceId: ChangeSourceId): Result<Readonly<{ before: readonly ChatPending[]; after: readonly ChatPending[] }>, InvalidStoredData> {
  if (source.readyBefore === null) {
    const [before, after] = [parsePendings(source.pendingsBefore, sourceId), parsePendings(source.pendingsAfter, sourceId)];
    if (!before.success) return before;
    return after.success ? ok({ before: before.data, after: after.data }) : after;
  }
  const [before, after] = [resolutionPendingsSchema.safeParse(source.pendingsBefore), resolutionPendingsSchema.safeParse(source.pendingsAfter)];
  if (before.success && after.success) return ok({ before: before.data, after: after.data });
  log.error({ event: "invalid_stored_pending_resolution", companyId: getCompanyId(), resolutionId: sourceId }, "invalid_stored_pending_resolution");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored pending resolution" });
}

/** The message of the order, or else the seller's choice with that id, its change rows and the pendings it touched; null when the order has neither. */
export async function findMessageChanges(orderId: OrderId, sourceId: ChangeSourceId): Promise<Result<MessageRowSource | null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const message = await prisma.orderMessage.findFirst({ where: { companyId, orderId, messageId: sourceId } });
    const choice = message ? null : await prisma.pendingResolution.findFirst({ where: { companyId, orderId, id: sourceId, kind: "added" } });
    const row = message ?? choice;
    if (!row) return ok(null);
    const source: StoredSource = { at: row.createdAt, undoneAt: row.undoneAt, pendingsBefore: row.pendingsBefore, pendingsAfter: row.pendingsAfter, discountsBefore: row.discountsBefore,
      readyBefore: choice ? choice.readyBefore : null };
    const own = choice ? Prisma.sql`"resolutionId" = ${sourceId}::uuid` : Prisma.sql`"messageId" = ${sourceId}::uuid AND "resolutionId" IS NULL`;
    const rows = await prisma.$queryRaw<ChangeRow[]>`SELECT ${changeColumns} FROM "OrderItemChange"
      WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid AND ${own} ORDER BY seq`;
    const changes = parseRows(rows);
    if (!changes.success) return changes;
    const pendings = parseSourcePendings(source, sourceId);
    if (!pendings.success) return pendings;
    const discounts = parseDiscountsBefore(source.discountsBefore, sourceId);
    if (!discounts.success) return discounts;
    return ok({ messageId: sourceId, at: source.at, undoneAt: source.undoneAt, changes: changes.data, pendingsBefore: pendings.data.before, pendingsAfter: pendings.data.after,
      discountsBefore: discounts.data, resolution: choice ? { readyBefore: choice.readyBefore } : null });
  } catch (cause) {
    return unavailable("unable_to_read_message_changes", cause, "Unable to read message changes");
  }
}

/** The changes of an undone source no longer count: their lines are back as before. A choice and its source message are undone apart. */
export const fromLiveSource = Prisma.sql`NOT CASE WHEN c."resolutionId" IS NULL
  THEN EXISTS (SELECT 1 FROM "OrderMessage" m WHERE m."companyId" = c."companyId" AND m."messageId" = c."messageId" AND m."undoneAt" IS NOT NULL)
  ELSE EXISTS (SELECT 1 FROM "PendingResolution" r WHERE r."companyId" = c."companyId" AND r.id = c."resolutionId" AND r."undoneAt" IS NOT NULL) END`;

async function readLaterChanges(orderId: OrderId, afterSeq: number, only: Prisma.Sql): Promise<Result<readonly OrderItemChange[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<ChangeRow[]>`SELECT ${changeColumns} FROM "OrderItemChange" c
      WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid AND seq > ${afterSeq}::int AND ${fromLiveSource} ${only}
      ORDER BY seq`;
    return parseRows(rows);
  } catch (cause) {
    return unavailable("unable_to_read_later_changes", cause, "Unable to read order changes");
  }
}

/** The order's changes with `seq` after the given one, whatever their verdict, except those of undone sources: they no longer block an earlier undo. */
export const findLaterChanges = (orderId: OrderId, afterSeq: number) => readLaterChanges(orderId, afterSeq, Prisma.empty);
/** The same, only the changes buyer messages made: what an unrecognized product has not seen yet. */
export const findLaterMessageChanges = (orderId: OrderId, afterSeq: number) => readLaterChanges(orderId, afterSeq, Prisma.sql`AND c."resolutionId" IS NULL`);

/** The changes these choices made to the order. */
export async function findResolutionChanges(orderId: OrderId, resolutionIds: readonly PendingResolutionId[]): Promise<Result<readonly OrderItemChange[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  if (resolutionIds.length === 0) return ok([]);
  try {
    return parseRows(await prisma.$queryRaw<ChangeRow[]>`SELECT ${changeColumns} FROM "OrderItemChange"
      WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid AND "resolutionId" = ANY(${[...resolutionIds]}::uuid[]) ORDER BY seq`);
  } catch (cause) {
    return unavailable("unable_to_read_resolution_changes", cause, "Unable to read order changes");
  }
}

/** The next free `position` among the changes of this message on this order, whoever made them. */
export async function findNextChangePosition(orderId: OrderId, messageId: ChatMessageId): Promise<Result<number, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    const last = await prisma.orderItemChange.findFirst({ where: { companyId, orderId, messageId }, orderBy: { position: "desc" }, select: { position: true } });
    return ok(last ? last.position + 1 : 0);
  } catch (cause) {
    return unavailable("unable_to_read_change_position", cause, "Unable to read order changes");
  }
}

/** The change rows of a seller's choice, after its resolution exists: kept from the start, so nothing asks for review, and superseding nothing. */
export async function saveResolutionChanges(resolutionId: PendingResolutionId, changes: readonly OrderItemChange[]): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  if (changes.length === 0) return ok(null);
  try {
    await prisma.orderItemChange.createMany({ data: changes.map((change) => ({ ...changeData(companyId, change), resolutionId, verdict: "kept" as const, verdictAt: change.createdAt })) });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_message_changes", cause, "Unable to save message changes");
  }
}

/** Undo is idempotent through `undoneAt`: only a message that is not undone yet is marked. */
export async function markMessageUndone(orderId: OrderId, messageId: ChatMessageId, userId: UserId, at: Date): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const marked = await prisma.orderMessage.updateMany({ where: { companyId, orderId, messageId, undoneAt: null }, data: { undoneAt: at, undoneById: userId } });
    if (marked.count !== 1) throw new Error("Locked message was not available for undo");
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_mark_message_undone", cause, "Unable to mark the message undone");
  }
}

/** `undone` replaces `kept`, `quantity_changed` and `removed`, and fills an empty verdict; `not_reviewed` and an earlier `undone` stay. One statement. */
export async function setUndoneVerdicts(orderId: OrderId, sourceId: ChangeSourceId, at: Date): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`UPDATE "OrderItemChange" SET verdict = 'undone', "verdictAt" = ${at}::timestamptz
      WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid AND COALESCE("resolutionId", "messageId") = ${sourceId}::uuid
        AND (verdict IS NULL OR verdict IN ('kept', 'quantity_changed', 'removed'))`;
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_set_undone_verdicts", cause, "Unable to set the undo verdicts");
  }
}

/** Undoing a message makes the lines it superseded current again: the changes it had superseded lose their superseder, whatever their verdict. */
export async function releaseSupersededChanges(orderId: OrderId, sourceId: ChangeSourceId): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`UPDATE "OrderItemChange" old SET "supersededById" = NULL
      FROM "OrderItemChange" n
      WHERE old."companyId" = ${companyId}::uuid AND old."orderId" = ${orderId}::uuid AND old."supersededById" = n.id
        AND n."companyId" = old."companyId" AND n."orderId" = old."orderId" AND COALESCE(n."resolutionId", n."messageId") = ${sourceId}::uuid`;
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_release_superseded_changes", cause, "Unable to release the superseded changes");
  }
}

/** An edit gives its verdict to the unverdicted changes of the edited items, superseded ones included, one statement per verdict kind. The first verdict of a change stays. */
export async function setVerdictsForEdit(orderId: OrderId, companyId: CompanyId, verdicts: EditVerdicts, at: Date): Promise<Result<null, PersistenceError>> {
  requireActiveTransaction(companyId);
  try {
    for (const { verdict, itemIds } of verdicts) {
      await prisma.$executeRaw`UPDATE "OrderItemChange" SET verdict = ${verdict}::"OrderItemChangeVerdict", "verdictAt" = ${at}::timestamptz
        WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid AND "itemId" = ANY(${[...itemIds] as OrderItemId[]}::uuid[]) AND verdict IS NULL`;
    }
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_set_edit_verdicts", cause, "Unable to set the edit verdicts");
  }
}

/** The last items edit, undo or confirmed review of the order, for the open questions. */
export async function saveSellerActedAt(orderId: OrderId, companyId: CompanyId, at: Date): Promise<Result<null, PersistenceError>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.order.updateMany({ where: { id: orderId, companyId }, data: { sellerActedAt: at } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_seller_acted_at", cause, "Unable to save the seller action");
  }
}
