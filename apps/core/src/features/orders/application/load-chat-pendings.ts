import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { SellableVariant } from "@core/src/features/orders/domain/catalog-order";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { pendingLife, type ChatPending, type ChatPendingId, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import { undoability, type OrderItemChange, type UndoRefusal } from "@core/src/features/orders/domain/message-changes";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { MessageRowSource } from "@core/src/features/orders/domain/order-review";
import type { PendingResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import { pendingQuestion, storedLanguageOf } from "@core/src/features/orders/application/pending-question";
import type { questionOfPending } from "@core/src/features/orders/application/load-order-review";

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
  findChatOrderTarget: (chatId: ChatId) => Promise<Result<ChatOrderTarget, PersistenceError | InvalidStoredData>>;
  findChatPendings: (chatId: ChatId) => Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>>;
  findChatOrdersOpenedSince: (chatId: ChatId, after: Date) => Promise<Result<readonly OrderAggregate[], PersistenceError | InvalidStoredData>>;
  /** The choices of these messages that are not undone, oldest first. */
  findResolutions: (chatId: ChatId, messageIds: readonly ChatMessageId[]) => Promise<Result<readonly PendingResolution[], PersistenceError | InvalidStoredData>>;
  findUnverdictedChanges: (orderId: OrderId) => Promise<Result<Readonly<{ lastSeq: number }>, PersistenceError | InvalidStoredData>>;
  findMessageChanges: (orderId: OrderId, sourceId: PendingResolutionId) => Promise<Result<MessageRowSource | null, PersistenceError | InvalidStoredData>>;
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
  return deps.inSnapshot(async () => {
    const state = await readState(chatId, messageIds, deps);
    if (!state.success) return state;
    const pendings = await oldestFirst(state.data.alive, deps);
    if (!pendings.success) return pendings;
    const current = pendings.data[0] ? await currentOf(pendings.data[0], state.data.target, access, deps) : ok(null);
    if (!current.success) return current;
    const resolutions = await shownResolutions(state.data, access, deps);
    if (!resolutions.success) return resolutions;
    return ok({ pendings: pendings.data.map((pending) => ({ id: pending.id, messageId: pending.sourceMessageId })), current: current.data, resolutions: resolutions.data });
  });
}

type ChatState = Readonly<{ target: ChatOrderTarget; stored: ChatPendings; alive: readonly ChatPending[]; resolutions: readonly PendingResolution[];
  openedSince: readonly OrderAggregate[]; now: Date }>;

async function readState<Product extends OfferedProduct>(chatId: ChatId, messageIds: readonly ChatMessageId[], deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<ChatState, PersistenceError | InvalidStoredData>> {
  const target = await deps.findChatOrderTarget(chatId);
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
  const { alive } = pendingLife(stored.data, { target: target.data, openedSince: openedSince.data }, now, deps.pendingTtlMs);
  return ok({ target: target.data, stored: stored.data, alive, resolutions: resolutions.data, openedSince: openedSince.data, now });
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
  const shown: ShownResolution[] = [];
  for (const resolution of state.resolutions) {
    const undo = await undoOf(resolution, state, deps);
    if (!undo.success) return undo;
    const { result } = resolution;
    const base = { id: resolution.id, messageId: resolution.messageId, byMe: resolution.userId === access.userId, undo: undo.data };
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

/** An added one is undone as a message is, while its order is the open one; a declined one while its pending would still be alive. */
async function undoOf<Product extends OfferedProduct>(resolution: PendingResolution, state: ChatState, deps: LoadChatPendingsDependencies<Product>):
  Promise<Result<ShownResolution["undo"], PersistenceError | InvalidStoredData>> {
  const { result } = resolution;
  if (result.kind === "declined") {
    const { ended } = pendingLife({ pendings: resolution.pendingsBefore }, { target: state.target, openedSince: state.openedSince }, state.now, deps.pendingTtlMs);
    return ok({ kind: ended.length === 0 ? "available" : "none" });
  }
  if (state.target.kind !== "open" || state.target.order.id !== result.orderId) return ok({ kind: "none" });
  const source = await deps.findMessageChanges(result.orderId, resolution.id);
  if (!source.success) return source;
  if (!source.data) return ok({ kind: "none" });
  const later = await deps.findLaterChanges(result.orderId, Math.max(0, ...source.data.changes.map((change) => change.seq)));
  if (!later.success) return later;
  const variants = source.data.changes.flatMap((change) => (change.before ? [change.before.variantId] : []));
  const sellable = variants.length > 0 ? await deps.findSellableVariants(variants) : ok<readonly SellableVariant[]>([]);
  if (!sellable.success) return sellable;
  const verdict = undoability({ order: state.target.order, message: source.data, pendings: state.stored.pendings, laterChanges: later.data, sellable: sellable.data });
  return ok(verdict.kind === "refused" ? { kind: "refused", reason: verdict.reason } : { kind: "available" });
}
