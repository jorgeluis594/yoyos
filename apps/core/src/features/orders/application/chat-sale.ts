import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CustomerReadError } from "@core/src/features/customers/application/settle-customer";
import type { Customer, CustomerId } from "@core/src/features/customers/domain/customer";
import { isEmptyContactCustomer } from "@core/src/features/orders/domain/order-customer";
import { keepHeld, recognizedPendings, type ChatPendingId, type ChatPendings, type StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { isOpenForMessageItems, type ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ResolvedItem } from "@core/src/features/orders/domain/pending-resolution";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ChatMemory } from "@core/src/features/orders/application/apply-chat-message";
import type { SaleChat } from "@core/src/features/orders/application/create-order";
import { lockPendings, type LockedPendings, type LockedPendingsDependencies } from "@core/src/features/orders/application/pending-choice";
import type { AttachOrder } from "@core/src/features/orders/application/reply-capabilities";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type Failure = PersistenceError | InvalidStoredData;

/** The chat a sale is saved from; `seenOrderNumber` is the highest number among the chat's orders when the sale was opened. */
export type ChatSaleInput = Readonly<{ chatId: ChatId; seenOrderNumber: OrderNumber | null }>;

export type ChatSaleError =
  | Failure
  | Readonly<{ code: "CHAT_NOT_FOUND"; message: string }>
  /** A message or a choice wrote an order in the chat while the sale was filled; nothing is saved. */
  | Readonly<{ code: "CHAT_ORDER_CREATED"; message: string; orderId: OrderId; number: OrderNumber }>;

export type FindSaleChat = (chatId: ChatId) => Promise<Result<Readonly<{ contactId: ContactId }> | null, PersistenceError>>;

export type ChatSaleDependencies = LockedPendingsDependencies & Readonly<{
  findSaleChat: FindSaleChat;
  findSavedOrder: (id: OrderId) => Promise<Result<OrderAggregate | null, Failure>>;
  /** The newest order of the chat, not cancelled, numbered above `above` and written by a buyer's message or a choice. */
  findWrittenChatOrder: (chatId: ChatId, above: number) => Promise<Result<Readonly<{ orderId: OrderId; number: OrderNumber }> | null, PersistenceError>>;
  ensureCustomerForContact: (contactId: ContactId) => Promise<Result<Readonly<{ customerId: CustomerId }>, PersistenceError | Readonly<{ code: "CONTACT_NOT_FOUND"; message: string }>>>;
  findCustomerForOrder: (input: Readonly<{ customerId: CustomerId }>) => Promise<Result<Customer | null, CustomerReadError>>;
  moveContactToCustomer: (input: Readonly<{ contactId: ContactId; from: CustomerId; to: CustomerId }>) => Promise<Result<Readonly<{ moved: boolean }>, PersistenceError>>;
  findProductIdsOfVariants: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, Failure>>;
  saveChatPendings: (chatId: ChatId, pendings: ChatPendings, memory: ChatMemory) => Promise<Result<null, Failure>>;
  insertSavedPending: (saved: SavedPending) => Promise<Result<null, Failure>>;
  recordCaseResolution: (pendingId: ChatPendingId, productId: ProductId) => Promise<Result<null, PersistenceError>>;
  /** Gives the order to the taking of the chat that has none. */
  attachOrder: AttachOrder;
  newSavedPendingId: () => SavedPendingId;
}>;

export type SavedPendingId = string & { readonly __brand: "SavedPendingId" };
/** A pending a sale of the chat resolved, with the line that took its product: what recognizes a late answer. */
export type SavedPending = Readonly<{ id: SavedPendingId; chatId: ChatId; orderId: OrderId; pendingId: ChatPendingId; item: ResolvedItem; createdAt: Date }>;

export type StartedChatSale =
  /** The order id was saved before: nothing else is done. */
  | Readonly<{ kind: "repeated"; order: OrderAggregate }>
  | Readonly<{ kind: "started"; locked: LockedPendings; chat: SaleChat }>;

/** Locks what a buyer message locks, refuses a sale the chat got ahead of, and reads who the sale is of. Part of the sale's transaction, before any other lock. */
export async function startChatSale(input: ChatSaleInput, orderId: OrderId, companyId: CompanyId, deps: ChatSaleDependencies): Promise<Result<StartedChatSale, ChatSaleError>> {
  const saved = await deps.findSavedOrder(orderId);
  if (!saved.success) return saved;
  if (saved.data) return ok({ kind: "repeated", order: saved.data });
  const found = await deps.findSaleChat(input.chatId);
  if (!found.success) return found;
  const notFound = { code: "CHAT_NOT_FOUND", message: "The chat does not exist" } as const;
  if (!found.data) return err(notFound);
  const { contactId } = found.data;
  const locked = await lockPendings({ companyId, chatId: input.chatId, contactId }, deps);
  if (!locked.success) return locked;
  const again = await deps.findSavedOrder(orderId);
  if (!again.success) return again;
  if (again.data) return ok({ kind: "repeated", order: again.data });
  const written = await deps.findWrittenChatOrder(input.chatId, input.seenOrderNumber ?? 0);
  if (!written.success) return written;
  if (written.data) return err({ code: "CHAT_ORDER_CREATED", message: "An order was written in the chat meanwhile", ...written.data });
  const ensured = await deps.ensureCustomerForContact(contactId);
  if (!ensured.success) return err(ensured.error.code === "CONTACT_NOT_FOUND" ? notFound : ensured.error);
  const customer = await deps.findCustomerForOrder({ customerId: ensured.data.customerId });
  if (!customer.success) return customer;
  if (!customer.data) return err({ code: "INVALID_STORED_DATA", message: "The customer of the contact does not exist" });
  const { id, name, phone } = customer.data;
  return ok({ kind: "started", locked: locked.data, chat: { chatId: input.chatId, contactId, customer: { id, name, phone, empty: isEmptyContactCustomer(customer.data) } } });
}

export type FinishedChatSale = Readonly<{ pendingsResolved: number; attached: boolean; openForMessages: boolean }>;

/** What the saved order does to the chat: the contact follows its customer, the pendings in the order stop waiting and a taking gets the order. */
export async function finishChatSale(order: OrderAggregate, { locked, chat }: Extract<StartedChatSale, { kind: "started" }>,
  deps: ChatSaleDependencies): Promise<Result<FinishedChatSale, Failure>> {
  // An empty contact customer counts as no customer: the contact leaves it when the order is of another one.
  if (chat.customer.empty && order.customerId && order.customerId !== chat.customer.id) {
    const moved = await deps.moveContactToCustomer({ contactId: chat.contactId, from: chat.customer.id, to: order.customerId });
    if (!moved.success) return moved;
  }
  const resolved = await resolvePendingsOfSale(order, chat.chatId, locked, deps);
  if (!resolved.success) return resolved;
  const attached = await deps.attachOrder(chat.chatId, order.id);
  if (!attached.success) return attached;
  return ok({ pendingsResolved: resolved.data, attached: attached.data.attached, openForMessages: isOpenForMessageItems(order, chat.chatId, locked.closing) });
}

const productsOf = (pending: StoredChatPending): readonly ProductId[] => pending.subject.kind === "variant" ? [pending.subject.productId]
  : pending.subject.kind === "product" ? pending.subject.candidates : [];

/** Each alive recognized pending whose product, or one of whose candidates, is in the order leaves the chat; the others are not touched. */
async function resolvePendingsOfSale(order: OrderAggregate, chatId: ChatId, locked: LockedPendings, deps: ChatSaleDependencies): Promise<Result<number, Failure>> {
  const waiting = recognizedPendings(locked.life.alive);
  if (waiting.length === 0) return ok(0);
  const productIds = await deps.findProductIdsOfVariants(order.items.map((item) => item.variantId));
  if (!productIds.success) return productIds;
  const taken = waiting.flatMap((pending) => {
    const item = order.items.find((line) => productsOf(pending).includes(productIds.data.get(line.variantId)!));
    if (!item) return [];
    const resolved: ResolvedItem = { productId: productIds.data.get(item.variantId)!, variantId: item.variantId, productName: item.productName,
      variantAttributes: item.variantAttributes, quantity: item.quantity };
    return [{ pendingId: pending.id, item: resolved }];
  });
  if (taken.length === 0) return ok(0);
  const gone = new Set(taken.map(({ pendingId }) => pendingId));
  const rest = locked.life.alive.filter((pending) => !gone.has(pending.id));
  // A remembered «listo» ends without outcome or notice with the last recognized pending.
  const readyRemembered = locked.stored.readyRemembered && recognizedPendings([...rest, ...locked.life.held]).length > 0;
  const saved = await deps.saveChatPendings(chatId, { pendings: keepHeld(rest, locked.life.held).pendings, readyRemembered }, locked.memory);
  if (!saved.success) return saved;
  for (const { pendingId, item } of taken) {
    const inserted = await deps.insertSavedPending({ id: deps.newSavedPendingId(), chatId, orderId: order.id, pendingId, item, createdAt: locked.now });
    if (!inserted.success) return inserted;
    const cased = await deps.recordCaseResolution(pendingId, item.productId);
    if (!cased.success) return cased;
  }
  return ok(taken.length);
}
