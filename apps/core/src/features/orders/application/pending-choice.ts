import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { pendingLife, type ChatPending, type ChatPendingId, type ChatPendings, type PendingLife } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ChatMemory } from "@core/src/features/orders/application/apply-chat-message";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import { readPendingLifeFacts, type FindDocumentClosedOrderIds } from "@core/src/features/orders/application/pending-life-facts";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type PendingChoiceError =
  | PersistenceError | InvalidStoredData
  | Readonly<{ code: "MESSAGE_NOT_FOUND" | "PENDING_RESOLVED" | "PENDING_CHANGED"; message: string }>
  | Readonly<{ code: "ORDER_CLOSED"; message: string; orderNumber: OrderNumber }>;

export type ChoiceMessage = Readonly<{ companyId: CompanyId; chatId: ChatId; contactId: ContactId }>;

export type LockedPendingsDependencies = Readonly<{
  lockContact: (contactId: ContactId) => Promise<Result<unknown, Readonly<{ message: string }>>>;
  findOrderClosing: () => Promise<Result<OrderClosing, PersistenceError | InvalidStoredData>>;
  findDocumentClosedOrderIds: FindDocumentClosedOrderIds<PersistenceError>;
  findChatOrderTargetForUpdate: (chatId: ChatId, closing: OrderClosing) => Promise<Result<ChatOrderTarget, PersistenceError | InvalidStoredData>>;
  findChatPendingsForUpdate: (chatId: ChatId) => Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>>;
  findChatMemory: (chatId: ChatId) => Promise<Result<ChatMemory, PersistenceError | InvalidStoredData>>;
  findChatOrdersOpenedSince: (chatId: ChatId, after: Date) => Promise<Result<readonly OrderAggregate[], PersistenceError | InvalidStoredData>>;
  findOrderNumbers: (ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, PersistenceError>>;
  clock: () => Date;
  pendingTtlMs: number;
}>;

export type LockedPendings = Readonly<{
  target: ChatOrderTarget;
  stored: ChatPendings;
  memory: ChatMemory;
  openedSince: readonly OrderAggregate[];
  life: PendingLife<ChatPending>;
  now: Date;
  closing: OrderClosing;
}>;

/** The chat of a message of the company; a message of another company is not there. */
export async function findChoiceMessage(messageId: ChatMessageId, companyId: CompanyId,
  find: (id: ChatMessageId) => Promise<Result<ChoiceMessage | null, PersistenceError | InvalidStoredData>>): Promise<Result<ChoiceMessage, PendingChoiceError>> {
  const found = await find(messageId);
  if (!found.success) return found;
  return found.data && found.data.companyId === companyId ? ok(found.data) : err({ code: "MESSAGE_NOT_FOUND", message: "The message does not exist" });
}

/** Locks what a buyer message locks, in its order: the contact, the open order and the pendings. Part of the choice's transaction. */
export async function lockPendings(message: ChoiceMessage, deps: LockedPendingsDependencies): Promise<Result<LockedPendings, PersistenceError | InvalidStoredData>> {
  const contact = await deps.lockContact(message.contactId);
  if (!contact.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: contact.error.message });
  const closing = await deps.findOrderClosing();
  if (!closing.success) return closing;
  const target = await deps.findChatOrderTargetForUpdate(message.chatId, closing.data);
  if (!target.success) return target;
  const stored = await deps.findChatPendingsForUpdate(message.chatId);
  if (!stored.success) return stored;
  const memory = await deps.findChatMemory(message.chatId);
  if (!memory.success) return memory;
  const orderless = stored.data.pendings.filter((pending) => !pending.order);
  const openedSince = orderless.length === 0 ? ok<readonly OrderAggregate[]>([])
    : await deps.findChatOrdersOpenedSince(message.chatId, new Date(Math.min(...orderless.map((pending) => pending.lastChangedAt.getTime()))));
  if (!openedSince.success) return openedSince;
  const now = deps.clock();
  const facts = await readPendingLifeFacts(stored.data.pendings, target.data, openedSince.data, closing.data, deps.findDocumentClosedOrderIds);
  if (!facts.success) return facts;
  const life = pendingLife(stored.data, facts.data, now, deps.pendingTtlMs);
  return ok({ target: target.data, stored: stored.data, memory: memory.data, openedSince: openedSince.data, life, now, closing: closing.data });
}

/** The pending while it is alive and as the seller saw it. */
export async function alivePending(locked: LockedPendings, pendingId: ChatPendingId, revision: Date, deps: LockedPendingsDependencies): Promise<Result<ChatPending, PendingChoiceError>> {
  const pending = locked.life.alive.find((candidate) => candidate.id === pendingId);
  if (!pending) {
    const closed = locked.life.ended.find(({ id }) => id === pendingId)?.reason === "order_closed" || locked.life.held.some(({ id }) => id === pendingId);
    return closed ? orderClosed(locked, pendingId, deps) : err({ code: "PENDING_RESOLVED", message: "The pending is no longer there" });
  }
  if (pending.lastChangedAt.getTime() !== revision.getTime()) return err({ code: "PENDING_CHANGED", message: "The pending changed" });
  return ok(pending);
}

async function orderClosed(locked: LockedPendings, pendingId: ChatPendingId, deps: LockedPendingsDependencies): Promise<Result<never, PendingChoiceError>> {
  const orderId = locked.stored.pendings.find((pending) => pending.id === pendingId)?.order?.orderId ?? locked.openedSince.at(-1)?.id;
  const closed = locked.target.kind === "closed" && (!orderId || locked.target.orderId === orderId) ? locked.target.number : null;
  if (closed !== null) return err({ code: "ORDER_CLOSED", message: "The order of the pending was closed", orderNumber: closed });
  const numbers = orderId ? await deps.findOrderNumbers([orderId]) : ok<ReadonlyMap<OrderId, number>>(new Map());
  if (!numbers.success) return numbers;
  const number = orderId ? numbers.data.get(orderId) : undefined;
  return err(number === undefined ? { code: "PENDING_RESOLVED", message: "The pending is no longer there" }
    : { code: "ORDER_CLOSED", message: "The order of the pending was closed", orderNumber: number as OrderNumber });
}
