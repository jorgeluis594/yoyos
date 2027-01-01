import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { OfferedVariant } from "@core/src/features/orders/domain/catalog-order";
import { applyChatActions, needsNewChatOrder, type ChatOrderBuyerCopy, type ChatOrderTarget, type NewChatOrderSeed, type ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import { keepHeld, recognizedPendings, type ChatPending, type ChatPendingId, type ChatPendings, type PendingSubject } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { diffMessageChanges, type ChangeSeq, type OrderItemChange, type OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import type { DiscountsBefore } from "@core/src/features/orders/domain/message-discounts";
import type { CompanyId, ContactId, OrderId, OrderItem, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import type { OrderAggregate, OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import type { PendingResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import { declinePending } from "@core/src/features/orders/domain/pending-transitions";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ChatMemory } from "@core/src/features/orders/application/apply-chat-message";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { alivePending, findChoiceMessage, lockPendings, type ChoiceMessage, type LockedPendings, type LockedPendingsDependencies, type PendingChoiceError } from "@core/src/features/orders/application/pending-choice";
import { saveChatOrder, writeChatOrder, type WriteChatOrderDependencies, type WriteChatOrderError } from "@core/src/features/orders/application/write-chat-order";
import type { AttachOrder } from "@core/src/features/orders/application/reply-capabilities";
import { acceptsOnlyAdditions } from "@core/src/features/orders/domain/message-order";
import { settleEditStock, type SettleEditStockDependencies } from "@core/src/features/orders/application/apply-items-edit";

/** The open order and its highest change the seller saw when choosing. */
export type SeenChanges = Readonly<{ orderId: OrderId; seq: number }>;
export type ResolvePendingInput = Readonly<{
  resolutionId: PendingResolutionId; messageId: ChatMessageId; pendingId: ChatPendingId; revision: Date;
  choice:
    | Readonly<{ kind: "add"; variantId: VariantId; quantity: PositiveInteger; seen: SeenChanges | null }>
    | Readonly<{ kind: "decline" }>;
}>;

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type ResolvePendingError =
  | PendingChoiceError | WriteChatOrderError | OrderDomainError
  | Readonly<{ code: "QUANTITY_ABOVE_LIMIT" | "SELLER_UNAVAILABLE"; message: string }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>;

export type ResolvedPending = Readonly<{
  resolutionId: PendingResolutionId;
  /** Null for a repeat, which wrote nothing. */
  written: null | Readonly<{
    chatId: ChoiceMessage["chatId"]; messageId: ChatMessageId; subject: PendingSubject["kind"]; orderId: OrderId | null; createdOrder: boolean;
    discountsRemoved: Readonly<{ orderDiscount: boolean; lineCount: number }> | null;
    /** The order open before the choice only took additions. */
    additionsOnly: boolean;
    /** The choice gave the order to a taking, so the chat is due. */
    attached?: true;
  }>;
}>;

/** A choice adds to one line what a seller's edit can, not the limit of one buyer message. */
const limits = { maxItemQuantity: 9999 as PositiveInteger };

export type ResolvePendingDependencies = LockedPendingsDependencies & WriteChatOrderDependencies & SettleEditStockDependencies & Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, ResolvePendingError>>) => Promise<Result<T, ResolvePendingError>>;
  findSourceMessage: (id: ChatMessageId) => Promise<Result<ChoiceMessage | null, PersistenceError | InvalidStoredData>>;
  findOfferedVariants: (ids: readonly VariantId[]) => Promise<Result<readonly OfferedVariant[], PersistenceError | InvalidStoredData>>;
  findResolution: (id: PendingResolutionId) => Promise<Result<PendingResolution | null, PersistenceError | InvalidStoredData>>;
  /** The changes of buyer messages, not undone, of the order past the given `seq`. */
  findLaterMessageChanges: (orderId: OrderId, afterSeq: number) => Promise<Result<readonly OrderItemChange[], PersistenceError | InvalidStoredData>>;
  ensureCustomerForContact: (contactId: ContactId) => Promise<Result<Readonly<{ customerId: CustomerId; buyer: ChatOrderBuyerCopy }>, PersistenceError | InvalidStoredData | Readonly<{ code: "CONTACT_NOT_FOUND"; message: string }>>>;
  mainBranchId: (companyId: CompanyId) => Promise<Result<BranchId, PersistenceError | InvalidStoredData>>;
  allocateNumber: (companyId: CompanyId) => Promise<Result<OrderNumber, PersistenceError | InvalidStoredData>>;
  saveChatPendings: (chatId: ChoiceMessage["chatId"], pendings: ChatPendings, memory: ChatMemory) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  insertResolution: (resolution: PendingResolution) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  findUnverdictedChanges: (orderId: OrderId) => Promise<Result<Readonly<{ lastSeq: number }>, PersistenceError | InvalidStoredData>>;
  /** The position after the last change row the message has in the order. */
  findNextChangePosition: (orderId: OrderId, messageId: ChatMessageId) => Promise<Result<number, PersistenceError>>;
  saveResolutionChanges: (resolutionId: PendingResolutionId, changes: readonly OrderItemChange[]) => Promise<Result<null, PersistenceError>>;
  recordCaseResolution: (pendingId: ChatPendingId, productId: ProductId) => Promise<Result<null, PersistenceError>>;
  /** Gives the order to the taking of the chat that has none. */
  attachOrder: AttachOrder;
  newOrderId: () => OrderId;
  newPendingId: () => ChatPendingId;
  newChangeId: () => OrderItemChangeId;
}>;

const productsOf = (pending: ChatPending): readonly ProductId[] => pending.subject.kind === "variant" ? [pending.subject.productId]
  : pending.subject.kind === "product" ? pending.subject.candidates : [];

/**
 * A seller adds the product of a pending or says the buyer does not want it, once: the resolution id is the idempotency key, and the pending
 * must be alive and as the seller saw it.
 */
export async function resolvePending(input: ResolvePendingInput, access: OrderAccess, deps: ResolvePendingDependencies): Promise<Result<ResolvedPending, ResolvePendingError>> {
  const message = await findChoiceMessage(input.messageId, access.companyId, deps.findSourceMessage);
  if (!message.success) return message;
  // Read before the locks, failed after the idempotency check: a repeat succeeds though the variant is no longer offered.
  const variants = input.choice.kind === "add" ? await deps.findOfferedVariants([input.choice.variantId]) : ok<readonly OfferedVariant[]>([]);
  if (!variants.success) return variants;
  return deps.transaction(access.companyId, async () => {
    const locked = await lockPendings(message.data, deps);
    if (!locked.success) return locked;
    const repeated = await deps.findResolution(input.resolutionId);
    if (!repeated.success) return repeated;
    if (repeated.data) {
      const kind = input.choice.kind === "add" ? "added" : "declined";
      return repeated.data.pendingId === input.pendingId && repeated.data.result.kind === kind ? ok<ResolvedPending>({ resolutionId: input.resolutionId, written: null })
        : err<ResolvePendingError>({ code: "PENDING_RESOLVED", message: "The id belongs to another choice" });
    }
    const pending = await alivePending(locked.data, input.pendingId, input.revision, deps);
    if (!pending.success) return pending;
    const choice: Choice = { input, access, message: message.data, locked: locked.data, pending: pending.data };
    return input.choice.kind === "decline" ? decline(choice, deps) : add(choice, input.choice, variants.data[0] ?? null, deps);
  });
}

type Choice = Readonly<{ input: ResolvePendingInput; access: OrderAccess; message: ChoiceMessage; locked: LockedPendings; pending: ChatPending }>;

const openOrderOf = (target: ChatOrderTarget) => (target.kind === "open" ? target.order : null);

const resolutionOf = ({ input, access, message, locked, pending }: Choice, result: PendingResolution["result"]): PendingResolution => ({
  id: input.resolutionId, chatId: message.chatId, messageId: pending.sourceMessageId, pendingId: pending.id, userId: access.userId as UserId, createdAt: locked.now,
  undoneAt: null, readyBefore: locked.stored.readyRemembered, pendingsBefore: [pending], pendingsAfter: [], result,
});

async function decline(choice: Choice, deps: ResolvePendingDependencies): Promise<Result<ResolvedPending, ResolvePendingError>> {
  const { locked, message, pending, input } = choice;
  const step = declinePending({ ...locked.stored, pendings: locked.life.alive }, pending.id);
  // The remembered «listo» ends without outcome or notice with the last recognized pending; the resolution keeps its previous value for the undo.
  const readyRemembered = step.set.readyRemembered && recognizedPendings([...step.set.pendings, ...locked.life.held]).length > 0;
  const saved = await deps.saveChatPendings(message.chatId, { pendings: keepHeld(step.set.pendings, locked.life.held).pendings, readyRemembered }, locked.memory);
  if (!saved.success) return saved;
  const orderId = openOrderOf(locked.target)?.id ?? null;
  const inserted = await deps.insertResolution(resolutionOf(choice, { kind: "declined", orderId, productIds: productsOf(pending) }));
  if (!inserted.success) return inserted;
  return ok({ resolutionId: input.resolutionId, written: { chatId: message.chatId, messageId: pending.sourceMessageId, subject: pending.subject.kind, orderId, createdOrder: false, discountsRemoved: null, additionsOnly: isCommitted(openOrderOf(locked.target)) } });
}

/** Whether a buyer message added or raised the variant in the open order after what the seller saw: the choice would add it twice. */
async function addedMeanwhile(target: ChatOrderTarget, variantId: VariantId, seen: SeenChanges | null, deps: ResolvePendingDependencies): Promise<Result<boolean, PersistenceError | InvalidStoredData>> {
  const order = openOrderOf(target);
  if (!order) return ok(false);
  const later = await deps.findLaterMessageChanges(order.id, seen?.orderId === order.id ? seen.seq : 0);
  if (!later.success) return later;
  return ok(later.data.some(({ before, after }) => after?.variantId === variantId && (before?.variantId !== variantId || after.quantity > before.quantity)));
}

async function add(choice: Choice, chosen: Extract<ResolvePendingInput["choice"], { kind: "add" }>, variant: OfferedVariant | null,
  deps: ResolvePendingDependencies): Promise<Result<ResolvedPending, ResolvePendingError>> {
  const { message, locked, pending, input } = choice;
  if (!variant) return err({ code: "VARIANT_NOT_FOUND", message: "The variant is not offered", variantId: chosen.variantId });
  if (pending.subject.kind === "unrecognized") {
    const meanwhile = await addedMeanwhile(locked.target, chosen.variantId, chosen.seen, deps);
    if (!meanwhile.success) return meanwhile;
    if (meanwhile.data) return err({ code: "PENDING_CHANGED", message: "A message added the product meanwhile" });
  }
  const productId = variant.productId as ProductId;
  const item = { variantId: chosen.variantId, productName: variant.productName, variantAttributes: variant.variantAttributes, sku: variant.sku, unitPrice: variant.unitPrice };
  const action: ResolvedChatAction = { kind: "resolve_pending", pendingId: pending.id, item, productId, quantity: chosen.quantity };
  const set: ChatPendings = { ...locked.stored, pendings: locked.life.alive };

  const seed = await newOrderSeed(choice, action, set, deps);
  if (!seed.success) return seed;
  const applied = applyChatActions(locked.target, set, [action], { newOrderId: deps.newOrderId, newItemId: deps.newItemId, newPendingId: deps.newPendingId }, locked.now, limits, seed.data.seed, undefined, undefined, locked.life.held);
  if (!applied.success) return applied;
  if (applied.data.outcomes.some((outcome) => outcome.kind === "quantity_above_limit")) return err({ code: "QUANTITY_ABOVE_LIMIT", message: "The line would hold too many units" });
  const written = await writeChatOrder(locked.target, applied.data, new Map(), deps);
  if (!written.success) return written;
  const { createdOrder, target: after, changes, pendings } = written.data.applied;
  const previous = openOrderOf(locked.target);
  const order = createdOrder ?? openOrderOf(after);
  if (!order) return err({ code: "INVALID_ORDER", message: "The choice left no order" });

  const changedOrder = previous && changes.added.length + changes.updated.length + changes.removedItemIds.length > 0 ? order : null;
  const customerId = seed.data.customerId;
  const saved = await saveChatOrder({ createdOrder: customerId ? createdOrder : null, link: customerId ? { chatId: message.chatId, customerId } : null, changedOrder, changes }, deps);
  if (!saved.success) return saved;
  const attached = await deps.attachOrder(message.chatId, order.id);
  if (!attached.success) return attached;
  const kept = await deps.saveChatPendings(message.chatId, { ...pendings, pendings: keepHeld(pendings.pendings, locked.life.held).pendings }, locked.memory);
  if (!kept.success) return kept;
  const removed = written.data.removed;
  const inserted = await deps.insertResolution(resolutionOf(choice, { kind: "added", orderId: order.id, createdOrder: createdOrder !== null,
    item: { productId, variantId: item.variantId, productName: item.productName, variantAttributes: item.variantAttributes, quantity: chosen.quantity },
    discountsBefore: removed, repeatedAt: null }));
  if (!inserted.success) return inserted;
  const rows = await recordChanges(choice, order.id, { before: previous?.items ?? [], after: order.items }, deps);
  if (!rows.success) return rows;
  const cased = await deps.recordCaseResolution(pending.id, productId);
  if (!cased.success) return cased;
  const additionsOnly = isCommitted(previous);
  if (previous && additionsOnly && changedOrder) {
    const settled = await settleEditStock(previous, changedOrder, { items: true, delivery: false }, [], choice.access.userId as UserId, deps);
    if (!settled.success) return settled;
  }
  return ok({ resolutionId: input.resolutionId, written: { chatId: message.chatId, messageId: pending.sourceMessageId, subject: pending.subject.kind, orderId: order.id, createdOrder: createdOrder !== null,
    discountsRemoved: discountsCount(removed), additionsOnly, ...(attached.data.attached ? { attached: true as const } : {}) } });
}

const isCommitted = (order: OrderAggregate | null): boolean => order !== null && acceptsOnlyAdditions(order);

const discountsCount = (removed: DiscountsBefore | null) =>
  removed && (removed.order || removed.lines.length > 0) ? { orderDiscount: removed.order !== null, lineCount: removed.lines.length } : null;

/** What a new order takes from the chat, read only when the choice creates one; the person who chose is its seller. */
async function newOrderSeed({ access, message, locked, pending }: Choice, action: ResolvedChatAction, set: ChatPendings, deps: ResolvePendingDependencies):
  Promise<Result<Readonly<{ seed: NewChatOrderSeed; customerId: CustomerId | null }>, ResolvePendingError>> {
  const base = { companyId: access.companyId, sellerId: access.userId as UserId, chatId: message.chatId, contactId: message.contactId, messageId: pending.sourceMessageId };
  if (!needsNewChatOrder(locked.target, set, [action], limits))
    return ok({ seed: { ...base, number: 1001 as OrderNumber, branchId: "" as BranchId, buyer: { kind: "none" } }, customerId: null });
  const customer = await deps.ensureCustomerForContact(message.contactId);
  if (!customer.success) return err(customer.error.code === "CONTACT_NOT_FOUND" ? { code: "MESSAGE_NOT_FOUND", message: customer.error.message } : customer.error);
  const branch = await deps.mainBranchId(access.companyId);
  if (!branch.success) return branch;
  const number = await deps.allocateNumber(access.companyId);
  if (!number.success) return number;
  return ok({ seed: { ...base, number: number.data, branchId: branch.data, buyer: customer.data.buyer }, customerId: customer.data.customerId });
}

/**
 * The change rows of the choice, under the buyer's message and kept: a person already looked at them. They supersede nothing, so an earlier
 * doubt on the same line keeps asking for review.
 */
async function recordChanges({ pending, locked, input }: Choice, orderId: OrderId, items: Readonly<{ before: readonly OrderItem[]; after: readonly OrderItem[] }>,
  deps: ResolvePendingDependencies): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const last = await deps.findUnverdictedChanges(orderId);
  if (!last.success) return last;
  const position = await deps.findNextChangePosition(orderId, pending.sourceMessageId);
  if (!position.success) return position;
  const diffed = diffMessageChanges({ orderId, messageId: pending.sourceMessageId, before: items.before, after: items.after, decision: () => ({ kind: "applied" }),
    openChanges: [], pendingsBefore: [], pendingsAfter: [], newChangeId: deps.newChangeId, at: locked.now, nextSeq: (last.data.lastSeq + 1) as ChangeSeq });
  return deps.saveResolutionChanges(input.resolutionId, diffed.changes.map((change) => ({ ...change, position: change.position + position.data })));
}
