import { isDeepStrictEqual } from "node:util";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { SellableVariant } from "@core/src/features/orders/domain/catalog-order";
import { ordersThatMayHold, pendingLife, type ChatPending, type ChatPendingId, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import { undoability, undoPlan, type ChangeSourceId, type UndoRefusal } from "@core/src/features/orders/domain/message-changes";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { OrderItemChanges } from "@core/src/features/orders/domain/order-edit";
import type { OrderAggregate, OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { OrderItemChange } from "@core/src/features/orders/domain/message-changes";
import type { MessageRowSource } from "@core/src/features/orders/domain/order-review";
import { acceptsOnlyAdditions } from "@core/src/features/orders/domain/message-order";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import type { StockDue } from "@core/src/features/orders/domain/stock-deduction";
import { settleEditStock, type SettleEditStockDependencies } from "@core/src/features/orders/application/apply-items-edit";
import type { FindDocumentClosedOrderIds } from "@core/src/features/orders/application/pending-life-facts";

/** `sourceId` is a message of the buyer or a choice of a seller. */
export type UndoMessageInput = Readonly<{ orderId: OrderId; sourceId: ChangeSourceId }>;
type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type UndoMessageError =
  | PersistenceError | InvalidStoredData | OrderDomainError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "MESSAGE_CHANGES_NOT_FOUND"; message: string }>
  | Readonly<{ code: "UNDO_REFUSED"; message: string; reason: UndoRefusal; variantId?: VariantId }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>;

export type UndoneMessage = Readonly<{
  order: OrderAggregate;
  /** False for a repeat: the message was already undone and nothing was written. */
  undone: boolean;
  changeCount: number;
  pendingsRestored: number;
  pendingsEnded: number;
  /** The seller's choice that was undone; null for a buyer message. */
  resolutionId: PendingResolutionId | null;
  /** Set when the undo settled the stock of a committed order. */
  stockDue: StockDue | null;
}>;

export type UndoMessageChangesDependencies = SettleEditStockDependencies & Readonly<{
  findOrderClosing: () => Promise<Result<OrderClosing, UndoMessageError>>;
  findDocumentClosedOrderIds: FindDocumentClosedOrderIds<UndoMessageError>;
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, UndoMessageError>>) => Promise<Result<T, UndoMessageError>>;
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, UndoMessageError>>;
  findChatPendingsForUpdate: (chatId: ChatId) => Promise<Result<ChatPendings, UndoMessageError>>;
  findMessageChanges: (orderId: OrderId, sourceId: ChangeSourceId) => Promise<Result<MessageRowSource | null, UndoMessageError>>;
  /** The order's changes with `seq` after the given one. */
  findLaterChanges: (orderId: OrderId, afterSeq: number) => Promise<Result<readonly OrderItemChange[], UndoMessageError>>;
  /** The unrecognized products this message had taken the place of, locked. */
  findAnsweredUnrecognized: (chatId: ChatId, messageId: ChatMessageId) => Promise<Result<readonly ChatPending[], UndoMessageError>>;
  /** Those products are to be resolved again. */
  clearUnrecognizedAnswered: (chatId: ChatId, ids: readonly ChatPendingId[]) => Promise<Result<null, UndoMessageError>>;
  markResolutionUndone: (resolutionId: PendingResolutionId, at: Date) => Promise<Result<null, UndoMessageError>>;
  findSellableVariants: (ids: readonly VariantId[]) => Promise<Result<readonly SellableVariant[], UndoMessageError>>;
  saveItemChanges: (order: OrderAggregate, changes: OrderItemChanges) => Promise<Result<null, UndoMessageError>>;
  saveChatPendings: (chatId: ChatId, pendings: ChatPendings) => Promise<Result<null, UndoMessageError>>;
  markMessageUndone: (orderId: OrderId, messageId: ChatMessageId, userId: UserId, at: Date) => Promise<Result<null, UndoMessageError>>;
  setUndoneVerdicts: (orderId: OrderId, sourceId: ChangeSourceId, at: Date) => Promise<Result<null, UndoMessageError>>;
  /** The changes this message superseded are the current ones again: their `supersededById` is cleared, so a doubtful one asks for review again. */
  releaseSupersededChanges: (orderId: OrderId, sourceId: ChangeSourceId) => Promise<Result<null, UndoMessageError>>;
  saveSellerActedAt: (orderId: OrderId, companyId: CompanyId, at: Date) => Promise<Result<null, UndoMessageError>>;
  clock: () => Date;
  newItemId: () => OrderItemId;
  /** Pendings without an order expire this long after their last change. */
  pendingTtlMs: number;
}>;

/**
 * Undoes the changes of one message or one choice, all or nothing, under the order lock. Lines and pendings come back one by one as the source found them. The
 * stock of a committed order is settled with the undo, and that order is answered as it was left. A repeat of an undone source answers the current state.
 */
export async function undoMessageChanges(input: UndoMessageInput, access: OrderAccess, deps: UndoMessageChangesDependencies): Promise<Result<UndoneMessage, UndoMessageError>> {
  return deps.transaction(access.companyId, async () => {
    const found = await deps.findOrderForUpdate(input.orderId, access.companyId);
    if (!found.success) return found;
    const order = found.data;
    if (!order || !order.chatId) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
    const message = await deps.findMessageChanges(input.orderId, input.sourceId);
    if (!message.success) return message;
    if (!message.data || message.data.changes.length === 0 && message.data.pendingsBefore.length === 0 && message.data.pendingsAfter.length === 0)
      return err({ code: "MESSAGE_CHANGES_NOT_FOUND", message: "The message changed nothing in this order" });
    const stored = await deps.findChatPendingsForUpdate(order.chatId);
    if (!stored.success) return stored;
    const choice = message.data.resolution ? { id: input.sourceId as PendingResolutionId, readyBefore: message.data.resolution.readyBefore } : null;
    const resolutionId = choice?.id ?? null;
    if (message.data.undoneAt) return ok<UndoneMessage>({ order, undone: false, changeCount: 0, pendingsRestored: 0, pendingsEnded: 0, resolutionId, stockDue: null });

    const lastSeq = Math.max(0, ...message.data.changes.map((change) => change.seq));
    const later = await deps.findLaterChanges(input.orderId, lastSeq);
    if (!later.success) return later;
    const restoredVariants = message.data.changes.flatMap((change) => (change.before ? [change.before.variantId] : []));
    const sellable = restoredVariants.length > 0 ? await deps.findSellableVariants(restoredVariants) : ok<readonly SellableVariant[]>([]);
    if (!sellable.success) return sellable;
    const closing = await deps.findOrderClosing();
    if (!closing.success) return closing;
    const verdict = undoability({ order, message: message.data, pendings: stored.data.pendings, laterChanges: later.data, sellable: sellable.data, closing: closing.data });
    if (verdict.kind === "refused")
      return err({ code: "UNDO_REFUSED", message: "The message cannot be undone", reason: verdict.reason, ...(verdict.variantId ? { variantId: verdict.variantId } : {}) });

    const now = deps.clock();
    const answered = choice ? ok<readonly ChatPending[]>([]) : await deps.findAnsweredUnrecognized(order.chatId, input.sourceId as ChatMessageId);
    if (!answered.success) return answered;
    const target = { kind: "open", order, productIds: new Map() } as const;
    const replaced = pendingLife({ pendings: answered.data }, { target, openedSince: [], closing: closing.data, documentClosedOrderIds: new Set() }, now, deps.pendingTtlMs).alive;
    // The pendings a document holds end first when the returning ones pass the limit.
    const mayHold = ordersThatMayHold(stored.data.pendings, target, [], closing.data);
    const documentClosed = mayHold.length > 0 ? await deps.findDocumentClosedOrderIds(mayHold) : ok<ReadonlySet<OrderId>>(new Set());
    if (!documentClosed.success) return documentClosed;
    const heldIds = new Set(stored.data.pendings.flatMap((pending) => (pending.order && documentClosed.data.has(pending.order.orderId) ? [pending.id] : [])));
    const plan = undoPlan({ order, message: message.data, pendings: stored.data.pendings, pendingTtlMs: deps.pendingTtlMs, now, newItemId: deps.newItemId, replaced, heldIds });
    if (!plan.success) return plan;
    const itemsChanged = Boolean(message.data.discountsBefore) || plan.data.changes.added.length + plan.data.changes.updated.length + plan.data.changes.removedItemIds.length > 0;
    if (itemsChanged) {
      const saved = await deps.saveItemChanges(plan.data.order, plan.data.changes);
      if (!saved.success) return saved;
    }
    if (replaced.length > 0) {
      const cleared = await deps.clearUnrecognizedAnswered(order.chatId, replaced.map((pending) => pending.id));
      if (!cleared.success) return cleared;
    }
    // A choice ended the remembered ready without a notice: undoing it brings the ready back.
    const next: ChatPendings = { pendings: plan.data.pendings, readyRemembered: stored.data.readyRemembered || (choice?.readyBefore ?? false) };
    if (!isDeepStrictEqual(next, stored.data)) {
      const saved = await deps.saveChatPendings(order.chatId, next);
      if (!saved.success) return saved;
    }
    const marked = choice ? await deps.markResolutionUndone(choice.id, now) : await deps.markMessageUndone(input.orderId, input.sourceId as ChatMessageId, access.userId, now);
    if (!marked.success) return marked;
    const verdicts = await deps.setUndoneVerdicts(input.orderId, input.sourceId, now);
    if (!verdicts.success) return verdicts;
    const released = await deps.releaseSupersededChanges(input.orderId, input.sourceId);
    if (!released.success) return released;
    const acted = await deps.saveSellerActedAt(input.orderId, access.companyId, now);
    if (!acted.success) return acted;
    let answer: Pick<UndoneMessage, "order" | "stockDue"> = { order: plan.data.order, stockDue: null };
    const linesChanged = plan.data.changes.added.length + plan.data.changes.updated.length + plan.data.changes.removedItemIds.length > 0;
    if (linesChanged && acceptsOnlyAdditions(order)) {
      // The deleted lines' rows are gone, so the listener is told their deducted units; lowered lines it settles itself.
      const returns = plan.data.changes.removedItemIds.flatMap((itemId) => {
        const line = order.items.find((item) => item.id === itemId);
        return line && line.stockDeductedQuantity > 0 ? [{ variantId: line.variantId, quantity: line.stockDeductedQuantity as PositiveInteger }] : [];
      });
      const settled = await settleEditStock(order, plan.data.order, { items: true, delivery: false }, returns, access.userId as UserId, deps);
      if (!settled.success) return settled;
      const read = await deps.findOrderForUpdate(input.orderId, access.companyId);
      if (!read.success) return read;
      answer = { order: read.data ?? settled.data.order, stockDue: settled.data.stockDue };
    }
    return ok<UndoneMessage>({ ...answer, undone: true, changeCount: message.data.changes.length, pendingsRestored: plan.data.pendingsRestored, pendingsEnded: plan.data.pendingsEnded, resolutionId });
  });
}
