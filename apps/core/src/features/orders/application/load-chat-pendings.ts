import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { SellableVariant } from "@core/src/features/orders/domain/catalog-order";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { ordersThatMayHold, pendingLife, type ChatPending, type ChatPendingId, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import { undoability, type OrderItemChange, type UndoRefusal } from "@core/src/features/orders/domain/message-changes";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { PendingResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { pendingQuestion, storedLanguageOf } from "@core/src/features/orders/application/pending-question";
import type { questionOfPending } from "@core/src/features/orders/application/load-order-review";
import type { FindAskedByYoyos } from "@core/src/features/orders/application/asked-by-yoyos";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import type { FindDocumentClosedOrderIds } from "@core/src/features/orders/application/pending-life-facts";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type LoadChatPendingsError = PersistenceError | InvalidStoredData | Readonly<{ code: "INVALID_INPUT"; message: string }>;

type ProductNames = Parameters<typeof questionOfPending>[1];
type OfferedProduct = Readonly<{ id: string }>;

export type CurrentPending<Product extends OfferedProduct> = Readonly<{
  id: ChatPendingId; messageId: ChatMessageId; revision: Date;
  kind: "product" | "variant" | "unrecognized" | "unavailable";
  /** Only for `unavailable`. */
  name: string | null;
  options: readonly Product[];
  known: Readonly<Record<string, string>>;
  quantity: number;
  question: SuggestedQuestion;
  seen: Readonly<{ orderId: OrderId; seq: number }> | null;
  askedByYoyos?: true;
}>;

export type ShownResolution = Readonly<{
  id: PendingResolutionId; messageId: ChatMessageId; byMe: boolean;
  added: Readonly<{ productName: string; values: readonly string[]; quantity: number; createdOrder: Readonly<{ id: OrderId; number: number }> | null }> | null;
  undo: Readonly<{ kind: "available" }> | Readonly<{ kind: "refused"; reason: UndoRefusal }> | Readonly<{ kind: "none" }>;
}>;

export type ChatPendingsView<Product extends OfferedProduct> = Readonly<{
  pendings: readonly Readonly<{ id: ChatPendingId; messageId: ChatMessageId }>[];
  current: CurrentPending<Product> | null;
  resolutions: readonly ShownResolution[];
}>;

export type LoadChatPendingsDependencies<Product extends OfferedProduct> = Readonly<{
  inSnapshot: <T>(work: () => Promise<Result<T, LoadChatPendingsError>>) => Promise<Result<T, LoadChatPendingsError>>;
  /** The chat of each of the company's messages; others are absent. */
  findMessageChats: (ids: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, ChatId>, PersistenceError | InvalidStoredData>>;
  findOrderClosing: () => Promise<Result<OrderClosing, PersistenceError | InvalidStoredData>>;
  findDocumentClosedOrderIds: FindDocumentClosedOrderIds<PersistenceError>;
  findChatOrderTarget: (chatId: ChatId, closing: OrderClosing) => Promise<Result<ChatOrderTarget, PersistenceError | InvalidStoredData>>;
  findChatPendings: (chatId: ChatId) => Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>>;
  findChatOrdersOpenedSince: (chatId: ChatId, after: Date) => Promise<Result<readonly OrderAggregate[], PersistenceError | InvalidStoredData>>;
  /** The choices of these messages that are not undone, oldest first. */
  findResolutions: (chatId: ChatId, messageIds: readonly ChatMessageId[]) => Promise<Result<readonly PendingResolution[], PersistenceError | InvalidStoredData>>;
  findUnverdictedChanges: (orderId: OrderId) => Promise<Result<Readonly<{ lastSeq: number }>, PersistenceError | InvalidStoredData>>;
  /** The changes these choices made to the order, each under its choice's id. */
  findResolutionChanges: (orderId: OrderId, resolutionIds: readonly PendingResolutionId[]) => Promise<Result<readonly OrderItemChange[], PersistenceError | InvalidStoredData>>;
  findLaterChanges: (orderId: OrderId, afterSeq: number) => Promise<Result<readonly OrderItemChange[], PersistenceError | InvalidStoredData>>;
  findSellableVariants: (ids: readonly VariantId[]) => Promise<Result<readonly SellableVariant[], PersistenceError | InvalidStoredData>>;
  findOrderNumbers: (ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, PersistenceError>>;
  findMessageTimes: (ids: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, Date>, PersistenceError>>;
  /** The offered products among these, with the stock of the warehouse the open order, or a new one, leaves from. */
  findOfferedProducts: (orderId: OrderId | null, productIds: readonly ProductId[], access: OrderAccess) => Promise<Result<readonly Product[], PersistenceError | InvalidStoredData>>;
  findProductNames: (ids: readonly ProductId[]) => Promise<Result<ProductNames, PersistenceError>>;
  findOutcome: (messageId: ChatMessageId) => Promise<Result<Readonly<{ outcomes: ChatMessageOutcomes }> | null, PersistenceError | InvalidStoredData>>;
  findBuyerLanguage: (companyId: CompanyId) => Promise<Result<BuyerLanguage, PersistenceError | InvalidStoredData>>;
  clock: () => Date;
  pendingTtlMs: number;
  /** Absent for a client that does not show what Yoyos asked. */
  findAskedByYoyos?: FindAskedByYoyos;
}>;

const maxMessages = 100;

const productIdsOf = (pending: ChatPending): readonly ProductId[] => pending.subject.kind === "variant" ? [pending.subject.productId]
  : pending.subject.kind === "product" ? pending.subject.candidates : [];

/** What the chat still waits for, the oldest with all it takes to resolve it, and the choices made over these messages. Writes nothing. */
export async function loadChatPendings<Product extends OfferedProduct>(messageIds: readonly ChatMessageId[], access: OrderAccess,
  deps: LoadChatPendingsDependencies<Product>): Promise<Result<ChatPendingsView<Product>, LoadChatPendingsError>> {
  if (messageIds.length < 1 || messageIds.length > maxMessages) return err({ code: "INVALID_INPUT", message: "Between 1 and 100 message ids are required" });
  const chats = await deps.findMessageChats(messageIds);
  if (!chats.success) return chats;
  const [chatId, ...others] = new Set(chats.data.values());
  if (!chatId) return ok({ pendings: [], current: null, resolutions: [] });
  if (others.length > 0) return err({ code: "INVALID_INPUT", message: "The messages belong to more than one chat" });
  const asked = deps.findAskedByYoyos ? await deps.findAskedByYoyos([chatId]) : null;
  if (asked && !asked.success) return asked;
  return deps.inSnapshot(async () => {
    const state = await readState(chatId, messageIds, deps);
    if (!state.success) return state;
    const pendings = await oldestFirst(state.data.alive, deps);
    if (!pendings.success) return pendings;
    const current = pendings.data[0] ? await currentOf(pendings.data[0], state.data.target, access, deps) : ok(null);
    if (!current.success) return current;
    const resolutions = await shownResolutions(state.data, access, deps);
    if (!resolutions.success) return resolutions;
    return ok({ pendings: pendings.data.map((pending) => ({ id: pending.id, messageId: pending.sourceMessageId })), resolutions: resolutions.data,
      current: current.data && asked?.data.get(chatId) === current.data.id ? { ...current.data, askedByYoyos: true as const } : current.data });
  });
}

type ChatState = Readonly<{ target: ChatOrderTarget; stored: ChatPendings; alive: readonly ChatPending[]; resolutions: readonly PendingResolution[];
  openedSince: readonly OrderAggregate[]; now: Date; closing: OrderClosing; documentClosedOrderIds: ReadonlySet<OrderId> }>;

async function readState<Product extends OfferedProduct>(chatId: ChatId, messageIds: readonly ChatMessageId[], deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<ChatState, PersistenceError | InvalidStoredData>> {
  const closing = await deps.findOrderClosing();
  if (!closing.success) return closing;
  const target = await deps.findChatOrderTarget(chatId, closing.data);
  if (!target.success) return target;
  const stored = await deps.findChatPendings(chatId);
  if (!stored.success) return stored;
  const resolutions = await deps.findResolutions(chatId, messageIds);
  if (!resolutions.success) return resolutions;
  const orderless = [...stored.data.pendings, ...resolutions.data.flatMap((resolution) => resolution.pendingsBefore)].filter((pending) => !pending.order);
  const openedSince = orderless.length === 0 ? ok<readonly OrderAggregate[]>([])
    : await deps.findChatOrdersOpenedSince(chatId, new Date(Math.min(...orderless.map((pending) => pending.lastChangedAt.getTime()))));
  if (!openedSince.success) return openedSince;
  const now = deps.clock();
  const all = [...stored.data.pendings, ...resolutions.data.flatMap((resolution) => resolution.pendingsBefore)];
  const mayHold = ordersThatMayHold(all, target.data, openedSince.data, closing.data);
  const documentClosed = mayHold.length > 0 ? await deps.findDocumentClosedOrderIds(mayHold) : ok<ReadonlySet<OrderId>>(new Set());
  if (!documentClosed.success) return documentClosed;
  const facts = { target: target.data, openedSince: openedSince.data, closing: closing.data, documentClosedOrderIds: documentClosed.data };
  const { alive } = pendingLife(stored.data, facts, now, deps.pendingTtlMs);
  return ok({ ...facts, stored: stored.data, alive, resolutions: resolutions.data, now });
}

/** By the time of the message each pending comes from, then by id. */
async function oldestFirst<Product extends OfferedProduct>(pendings: readonly ChatPending[], deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<readonly ChatPending[], PersistenceError>> {
  if (pendings.length === 0) return ok([]);
  const times = await deps.findMessageTimes(pendings.map((pending) => pending.sourceMessageId));
  if (!times.success) return times;
  const timeOf = (pending: ChatPending) => times.data.get(pending.sourceMessageId)?.getTime() ?? 0;
  return ok([...pendings].sort((a, b) => timeOf(a) - timeOf(b) || a.id.localeCompare(b.id)));
}

async function currentOf<Product extends OfferedProduct>(pending: ChatPending, target: ChatOrderTarget, access: OrderAccess, deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<CurrentPending<Product>, PersistenceError | InvalidStoredData>> {
  const order = target.kind === "open" ? target.order : null;
  const ids = productIdsOf(pending);
  const offered = ids.length > 0 ? await deps.findOfferedProducts(order?.id ?? null, ids, access) : ok<readonly Product[]>([]);
  if (!offered.success) return offered;
  // A doubtful pending keeps the candidates still offered, in the order it holds them.
  const options = ids.flatMap((productId) => offered.data.find((product) => product.id === productId) ?? []);
  const unavailable = ids.length > 0 && options.length === 0;
  const names = await deps.findProductNames(ids);
  if (!names.success) return names;
  const stored = await deps.findOutcome(pending.sourceMessageId);
  if (!stored.success) return stored;
  const outcomes = stored.data?.outcomes ?? null;
  const language = storedLanguageOf(outcomes);
  const buyer = language ? ok(language) : await deps.findBuyerLanguage(access.companyId);
  if (!buyer.success) return buyer;
  const seen = order ? await deps.findUnverdictedChanges(order.id) : null;
  if (seen && !seen.success) return seen;
  return ok({ id: pending.id, messageId: pending.sourceMessageId, revision: pending.lastChangedAt, kind: unavailable ? "unavailable" : pending.subject.kind,
    name: unavailable ? names.data.get(ids[0]!)?.name ?? null : null, options, known: pending.known, quantity: pending.quantity,
    question: pendingQuestion(pending, outcomes, names.data, buyer.data), seen: order && seen ? { orderId: order.id, seq: seen.data.lastSeq } : null });
}

async function shownResolutions<Product extends OfferedProduct>(state: ChatState, access: OrderAccess, deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<readonly ShownResolution[], PersistenceError | InvalidStoredData>> {
  const added = state.resolutions.flatMap((resolution) => (resolution.result.kind === "added" ? [resolution.result] : []));
  const numbers = await deps.findOrderNumbers(added.flatMap((result) => (result.createdOrder ? [result.orderId] : [])));
  if (!numbers.success) return numbers;
  const names = await deps.findProductNames([...new Set(added.map((result) => result.item.productId))]);
  if (!names.success) return names;
  const facts = await readUndoFacts(state, deps);
  if (!facts.success) return facts;
  const shown: ShownResolution[] = [];
  for (const resolution of state.resolutions) {
    const { result } = resolution;
    const base = { id: resolution.id, messageId: resolution.messageId, byMe: resolution.userId === access.userId, undo: undoOf(resolution, state, facts.data, deps.pendingTtlMs) };
    if (result.kind === "declined") { shown.push({ ...base, added: null }); continue; }
    const attributes = names.data.get(result.item.productId)?.attributeNames ?? [];
    const position = (name: string) => attributes.indexOf(name.toLowerCase());
    const values = Object.entries(result.item.variantAttributes).sort(([a], [b]) => position(a) - position(b)).map(([, value]) => value);
    const number = result.createdOrder ? numbers.data.get(result.orderId) : undefined;
    shown.push({ ...base, added: { productName: result.item.productName, values, quantity: result.item.quantity,
      createdOrder: number === undefined ? null : { id: result.orderId, number } } });
  }
  return ok(shown);
}

type UndoFacts = Readonly<{ changes: readonly OrderItemChange[]; later: readonly OrderItemChange[]; sellable: readonly SellableVariant[] }>;

/** What the undo of the choices of the open order reads: one read of each kind for all of them, however many there are. */
async function readUndoFacts<Product extends OfferedProduct>(state: ChatState, deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<UndoFacts, PersistenceError | InvalidStoredData>> {
  const orderId = state.target.kind === "open" ? state.target.order.id : null;
  const ids = state.resolutions.flatMap((resolution) => (resolution.result.kind === "added" && resolution.result.orderId === orderId ? [resolution.id] : []));
  if (!orderId || ids.length === 0) return ok({ changes: [], later: [], sellable: [] });
  const changes = await deps.findResolutionChanges(orderId, ids);
  if (!changes.success) return changes;
  // From the oldest change on: each undo only looks at the other sources' changes after its own.
  const later = await deps.findLaterChanges(orderId, changes.data.length > 0 ? Math.min(...changes.data.map((change) => change.seq)) : 0);
  if (!later.success) return later;
  const variants = [...new Set(changes.data.flatMap((change) => (change.before ? [change.before.variantId] : [])))];
  const sellable = variants.length > 0 ? await deps.findSellableVariants(variants) : ok<readonly SellableVariant[]>([]);
  if (!sellable.success) return sellable;
  return ok({ changes: changes.data, later: later.data, sellable: sellable.data });
}

/** An added one is undone as a message is, while its order is the open one; a declined one while its pending would still be alive. */
function undoOf(resolution: PendingResolution, state: ChatState, facts: UndoFacts, pendingTtlMs: number): ShownResolution["undo"] {
  const { result } = resolution;
  if (result.kind === "declined") {
    const { ended, held } = pendingLife({ pendings: resolution.pendingsBefore }, state, state.now, pendingTtlMs);
    return { kind: ended.length + held.length === 0 ? "available" : "none" };
  }
  if (state.target.kind !== "open" || state.target.order.id !== result.orderId) return { kind: "none" };
  const message = { messageId: resolution.id, changes: facts.changes.filter((change) => change.messageId === resolution.id),
    pendingsBefore: resolution.pendingsBefore, pendingsAfter: resolution.pendingsAfter, discountsBefore: result.discountsBefore };
  const verdict = undoability({ order: state.target.order, message, pendings: state.stored.pendings, laterChanges: facts.later, sellable: facts.sellable, closing: state.closing });
  return verdict.kind === "refused" ? { kind: "refused", reason: verdict.reason } : { kind: "available" };
}
