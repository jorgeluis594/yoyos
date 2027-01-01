import { ok } from "@shared/functional";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import type { RecentChatMessage, RecentChatMessagesQuery } from "@core/src/features/chats/composition";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatSourceMessage } from "@core/src/features/orders/application/chat-source-message";
import type { StoredChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import type { PhotoSearch } from "@core/src/features/products/domain/photo-search";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import { pendingLife, recognizedPendings, type StoredChatPending, type ChatPendings, type LastIncomingPhoto, type PendingLife } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { capContextText, fitReadingInput, type BudgetCut, type ReadingBudgets } from "@core/src/features/orders/domain/reader/budgets";
import type { SentList } from "@core/src/features/orders/domain/reader/list-pick";
import type { ReplyReadingContext } from "@core/src/features/orders/application/reply-capabilities";
import { numberPhotoProducts } from "@core/src/features/orders/domain/reader/photo-refs";
import type { ContextMessageRef, ContextPhoto, ItemRef, PendingRef, ReadingContextMessage, ReadingEndedPending, ReadingInput, ReadingItem, ReadingPending } from "@core/src/features/orders/domain/reader/readings";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import { readPendingLifeFacts, type FindDocumentClosedOrderIds } from "@core/src/features/orders/application/pending-life-facts";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type LoadReadingContextError = PersistenceError | InvalidStoredData;

/** The message the reader reads: its times anchor the context window (the sent time, or the received time when there is none). */
export type ReadingMessage = ChatSourceMessage & Readonly<{ sentAt: Date | null; receivedAt: Date }>;

export type LoadReadingContextDependencies = Readonly<{
  findRecentChatMessages: (query: RecentChatMessagesQuery) => Promise<Result<readonly RecentChatMessage[], LoadReadingContextError>>;
  /** The stored masks of the messages; a message without one is absent. */
  findMaskedTexts: (messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, string>, LoadReadingContextError>>;
  findOutcome: (messageId: ChatMessageId) => Promise<Result<StoredChatMessageOutcome | null, LoadReadingContextError>>;
  findDocumentClosedOrderIds: FindDocumentClosedOrderIds<LoadReadingContextError>;
  findChatOrdersOpenedSince: (chatId: ChatId, since: Date) => Promise<Result<readonly OrderAggregate[], LoadReadingContextError>>;
  /** The currency of the company's prices, or null when the company has none on record. */
  findShopCurrency: () => Promise<Result<Currency | null, LoadReadingContextError>>;
  /** What the search of each of these photo messages answered; a message without a stored search is absent. */
  findPhotoSearches: (messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, PhotoSearch>, LoadReadingContextError>>;
  /** The catalog products of the pendings, named to the stages with the values their variants still leave open. */
  findProductsForReading: (productIds: readonly ProductId[]) => Promise<Result<readonly ProductForReading[], LoadReadingContextError>>;
  clock: () => Date;
  pendingTtlMs: number;
  budgets: ReadingBudgets;
}>;

export type ReadingContextData = Readonly<{
  /** The chat's order, as the caller read it. */
  target: ChatOrderTarget;
  /** The chat's recognized pendings split into those alive and those that ended. */
  life: PendingLife<StoredChatPending>;
  /** The bounded input of the three stages. */
  input: ReadingInput;
  /** The message each context ref stands for, only for the context the input keeps. */
  contextMessageIds: ReadonlyMap<ContextMessageRef, ChatMessageId>;
  /** The stored masks of the kept context messages. */
  masks: ReadonlyMap<ChatMessageId, string>;
  /** Kept messages received during an order taking that have no stored mask: the data words they hold are unknown, so none of their text is stored. */
  unread?: ReadonlySet<ChatMessageId>;
  /** The outcome of the latest incoming photo of the window, kept or cut from the input; a null outcome is a history photo nobody read. */
  photoOutcome: Readonly<{ ref: ContextMessageRef; messageId: ChatMessageId; outcome: StoredChatMessageOutcome | null; search: PhotoSearch | null }> | null;
  cut: BudgetCut;
  /** The numbered list the reading may pick from; absent unless the message is read with automatic replies on. */
  replyList?: SentList | null;
}>;

const hasPhoto = (message: RecentChatMessage) => message.type === "image" && message.direction === "incoming";

/** What a photo showed, with the current names of the products shown; one that is no longer offered is not named. */
function contextPhotoOf(search: PhotoSearch, products: ReadonlyMap<ProductId, ProductForReading>): Omit<ContextPhoto, "products"> & { products: readonly Omit<ContextPhoto["products"][number], "ref">[] } {
  return { seen: search.seen, askedValues: search.askedValues, products: shownProductsOf(search).flatMap((productId) => {
    const product = products.get(productId);
    return product && !product.hidden ? [{ productId, name: product.name }] : [];
  }) };
}

const shownProductsOf = (search: PhotoSearch) => search.products.filter(({ role }) => role === "shown").map(({ productId }) => productId);

function contextOf(oldestFirst: readonly RecentChatMessage[], masks: ReadonlyMap<ChatMessageId, string>, maxChars: number,
  searches: ReadonlyMap<ChatMessageId, PhotoSearch>, products: ReadonlyMap<ProductId, ProductForReading>): readonly ReadingContextMessage[] {
  const photos = numberPhotoProducts(oldestFirst.map(({ id }) => { const search = searches.get(id); return search ? contextPhotoOf(search, products) : null; }));
  return oldestFirst.map((message, index) => {
    const text = message.text ?? message.caption;
    return { ref: `M${index + 1}` as ContextMessageRef, direction: message.direction, kind: message.type, text: text === null ? null : capContextText(text, maxChars),
      sentAt: message.sentAt, masked: masks.has(message.id), ...(photos[index] ? { photo: photos[index] } : {}) };
  });
}

function itemsOf(target: ChatOrderTarget, maxItems: number): readonly ReadingItem[] {
  if (target.kind !== "open") return [];
  return target.order.items.slice(0, maxItems).map((item, index) => ({ ref: `I${index + 1}` as ItemRef, itemId: item.id, productId: target.productIds.get(item.variantId) ?? null,
    variantId: item.variantId, productName: item.productName, variantAttributes: item.variantAttributes, quantity: item.quantity }));
}

/** The attributes a pending on one product still lacks, each with the values of the sellable variants that fit what is known. */
function missingOf(product: ProductForReading, known: Readonly<Record<string, string>>): ReadingPending["missing"] {
  const fitting = product.variants.filter(({ variantAttributes }) => Object.entries(known).every(([name, value]) => variantAttributes[name] === undefined || variantAttributes[name] === value));
  return product.attributes.filter(({ name }) => known[name] === undefined).flatMap(({ name }) => {
    const values = [...new Set(fitting.flatMap(({ variantAttributes }) => (variantAttributes[name] === undefined ? [] : [variantAttributes[name]])))];
    return values.length ? [{ name, values }] : [];
  });
}

function pendingsOf(alive: readonly StoredChatPending[], products: ReadonlyMap<ProductId, ProductForReading>): readonly ReadingPending[] {
  return alive.map((pending, index) => {
    const productIds = pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates;
    const listed = productIds.flatMap((id) => (products.has(id) ? [products.get(id)!] : []));
    const named = listed.length === productIds.length ? { productNames: listed.map(({ name }) => name) } : {};
    const missing = productIds.length === 1 && listed.length === 1 ? { missing: missingOf(listed[0]!, pending.known) } : {};
    return { ref: `Q${index + 1}` as PendingRef, pendingId: pending.id, productIds, known: pending.known, quantity: pending.quantity, doubtful: pending.doubt !== null, ...named, ...missing };
  });
}

/**
 * The pendings that ended within the context window (last changed since `since`), numbered after the alive ones;
 * the stored set holds each one until this message is applied.
 */
function endedPendingsOf(life: PendingLife, stored: readonly StoredChatPending[], products: ReadonlyMap<ProductId, ProductForReading>, firstNumber: number, since: Date): readonly ReadingEndedPending[] {
  const byId = new Map(stored.map((pending) => [pending.id, pending] as const));
  const recent = life.ended.flatMap(({ id, reason }) => {
    const pending = byId.get(id);
    return pending && pending.lastChangedAt >= since ? [{ pending, id, reason }] : [];
  });
  return recent.map(({ pending, id, reason }, index): ReadingEndedPending => {
    const productIds = pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates;
    const listed = productIds.flatMap((productId) => {
      const product = products.get(productId);
      return product ? [product] : [];
    });
    return { ref: `Q${firstNumber + index}` as PendingRef, pendingId: id, productIds, known: pending.known, quantity: pending.quantity,
      ...(listed.length === productIds.length ? { productNames: listed.map(({ name }) => name) } : {}), ended: reason };
  });
}

async function openedSinceOf(deps: LoadReadingContextDependencies, chatId: ChatId, pendings: ChatPendings) {
  const orderless = pendings.pendings.filter((pending) => !pending.order);
  if (!orderless.length) return ok<readonly OrderAggregate[]>([]);
  return await deps.findChatOrdersOpenedSince(chatId, new Date(Math.min(...orderless.map((pending) => pending.lastChangedAt.getTime()))));
}

/** The sent replies inside the context window, keyed by an id no chat message has. */
function sentRepliesOf(reply: ReplyReadingContext | null, anchor: Date, budgets: ReadingBudgets): ReadonlyMap<ChatMessageId, RecentChatMessage> {
  const since = anchor.getTime() - budgets.contextHours * 3_600_000;
  const inWindow = (reply?.sentReplies ?? []).filter(({ at }) => at.getTime() >= since && at.getTime() < anchor.getTime());
  return new Map(inWindow.map(({ at, text }, index) => {
    const id = `sent-reply-${index}` as ChatMessageId;
    return [id, { id, direction: "outgoing", type: "text", text, caption: null, sentAt: at, receivedAt: at, imageId: null, fromHistory: false }];
  }));
}

/** The chat's messages and Yoyos' own replies by time, the newest `limit` of both, oldest first. */
const withSentReplies = (messages: readonly RecentChatMessage[], sent: ReadonlyMap<ChatMessageId, RecentChatMessage>, limit: number): readonly RecentChatMessage[] =>
  sent.size === 0 ? messages : [...messages, ...sent.values()].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime()).slice(-limit);

/**
 * The reading input of one message: the chat's recent messages (both directions, within the window, newest `contextMessages`), their stored masks,
 * the outcome of the latest incoming photo of the window, the order lines and the alive pendings, with short refs, under the stage input budget.
 * All reads are outside the message transaction.
 */
export async function loadReadingContext(deps: LoadReadingContextDependencies, message: ReadingMessage, target: ChatOrderTarget, stored: ChatPendings,
  photoMemory: LastIncomingPhoto | null, closing: OrderClosing, reply: ReplyReadingContext | null = null): Promise<Result<ReadingContextData, LoadReadingContextError>> {
  const { budgets } = deps;
  // Unrecognized products are never part of what the stages read.
  const pendings = { ...stored, pendings: recognizedPendings(stored.pendings) };
  const found = await deps.findRecentChatMessages({ chatId: message.chatId, anchor: message.sentAt ?? message.receivedAt, messageId: message.id,
    limit: budgets.contextMessages, windowHours: budgets.contextHours });
  if (!found.success) return found;
  const anchor = message.sentAt ?? message.receivedAt;
  const sent = sentRepliesOf(reply, anchor, budgets);
  const recent = withSentReplies([...found.data].reverse(), sent, budgets.contextMessages);
  const latestPhoto = [...recent].reverse().find(hasPhoto);
  const [masks, searches, photo, openedSince, currency] = await Promise.all([
    deps.findMaskedTexts(recent.filter(({ id }) => !sent.has(id)).map(({ id }) => id)),
    deps.findPhotoSearches(recent.filter(hasPhoto).map(({ id }) => id)),
    latestPhoto ? deps.findOutcome(latestPhoto.id) : Promise.resolve(ok<StoredChatMessageOutcome | null>(null)),
    openedSinceOf(deps, message.chatId, pendings),
    deps.findShopCurrency(),
  ]);
  if (!masks.success) return masks;
  if (!searches.success) return searches;
  if (!photo.success) return photo;
  if (!openedSince.success) return openedSince;
  if (!currency.success) return currency;
  const pendingProductIds = [...new Set(pendings.pendings.flatMap(({ subject }) => (subject.kind === "variant" ? [subject.productId] : subject.candidates)))];
  // The pendings' products and the ones the photos showed are named by one read.
  const readProductIds = [...new Set([...pendingProductIds, ...[...searches.data.values()].flatMap(shownProductsOf)])];
  const catalog = readProductIds.length ? await deps.findProductsForReading(readProductIds) : ok<readonly ProductForReading[]>([]);
  if (!catalog.success) return catalog;
  const facts = await readPendingLifeFacts(pendings.pendings, target, openedSince.data, closing, deps.findDocumentClosedOrderIds);
  if (!facts.success) return facts;
  const life = pendingLife(pendings, facts.data, deps.clock(), deps.pendingTtlMs);
  const productsById = new Map(catalog.data.map((product) => [product.productId, product] as const));
  // A reply of Yoyos has nothing to mask, and is no chat message the trace or the masks may point at.
  const context = contextOf(recent, masks.data, budgets.contextMessageChars, searches.data, productsById).map((line, index) => (sent.has(recent[index]!.id) ? { ...line, masked: true } : line));
  const current = { messageId: message.id, kind: message.imageId ? "image" : "text", text: message.text ?? message.caption ?? "" };
  const endedPendings = endedPendingsOf(life, pendings.pendings, productsById, life.alive.length + 1, new Date(anchor.getTime() - budgets.contextHours * 3_600_000));
  const fitted = fitReadingInput({ current, context, items: itemsOf(target, budgets.maxItems), pendings: pendingsOf(life.alive, productsById), ...(endedPendings.length ? { endedPendings } : {}), photoMemory, photo: null, ...(currency.data ? { currency: currency.data } : {}),
    ...(reply ? { reply: { list: reply.lastList?.products.map(({ name }) => name) ?? null } } : {}), ...(reply?.taking ? { taking: { asked: reply.taking.asked } } : {}) }, budgets.stageInputMaxChars);
  const idOf = new Map(context.map(({ ref }, index) => [ref, recent[index]!.id] as const));
  const kept = fitted.input.context.map(({ ref }) => [ref, idOf.get(ref)!] as const).filter(([, id]) => !sent.has(id));
  const handedOverAt = reply?.taking?.handedOverAt;
  const receivedAt = new Map(recent.map(({ id, receivedAt: at }) => [id, at]));
  const unread = handedOverAt ? new Set(kept.flatMap(([, id]) => (!masks.data.has(id) && receivedAt.get(id)! > handedOverAt ? [id] : []))) : null;
  const photoOutcome = latestPhoto && (photo.data || latestPhoto.fromHistory) ? { ref: context[recent.indexOf(latestPhoto)]!.ref, messageId: latestPhoto.id, outcome: photo.data,
    search: searches.data.get(latestPhoto.id) ?? null } : null;
  return ok({ target, life, input: fitted.input, contextMessageIds: new Map(kept), masks: new Map(kept.flatMap(([, id]) => (masks.data.has(id) ? [[id, masks.data.get(id)!] as const] : []))),
    ...(unread?.size ? { unread } : {}), photoOutcome, cut: fitted.cut, ...(reply ? { replyList: reply.lastList } : {}) });
}
