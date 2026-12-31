import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatPendingId, ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { recognizedPendings, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { namedOrderIds, namedPendingIds, openQuestionsOf, type OrderQuestionFacts } from "@core/src/features/orders/domain/open-questions";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { FindAskedByYoyos } from "@core/src/features/orders/application/asked-by-yoyos";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type FindOpenQuestionsError = Failure | Readonly<{ code: "INVALID_INPUT"; message: string }>;

export type StoredOutcome = Readonly<{ messageId: ChatMessageId; outcomes: ChatMessageOutcomes; readAt: Date }>;
export type ChatQuestionState = Readonly<{ pendingIds: readonly ChatPendingId[]; lastRequestAt: Date | null }>;

/** The pendings and product names are read only when a chat has a pending Yoyos asked, to tell which question is about it. */
export type AskedByYoyosReads = Readonly<{
  find: FindAskedByYoyos;
  findChatPendings: (chatId: ChatId) => Promise<Result<ChatPendings, Failure>>;
  findProductNames: (ids: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, Readonly<{ name: string }>>, Failure>>;
}>;

export type FindOpenQuestionsDependencies = Readonly<{
  /** The outcomes of the company's messages among these ids; others are absent. */
  findOutcomes: (messageIds: readonly ChatMessageId[]) => Promise<Result<readonly StoredOutcome[], Failure>>;
  /** The chat of each message, by primary key. */
  findMessageChats: (messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, ChatId>, Failure>>;
  findOrderClosing: () => Promise<Result<OrderClosing, Failure>>;
  /** The pendings' ids and `lastRequestAt` of each chat that has a row. */
  findChatQuestionStates: (chatIds: readonly ChatId[], closing: OrderClosing) => Promise<Result<ReadonlyMap<ChatId, ChatQuestionState>, Failure>>;
  findOrderQuestionFacts: (orderIds: readonly OrderId[], closing: OrderClosing) => Promise<Result<ReadonlyMap<OrderId, OrderQuestionFacts>, Failure>>;
  /** The messages among these that left an unrecognized product still to be resolved. */
  findUnrecognizedMessageIds: (chatIds: readonly ChatId[], messageIds: readonly ChatMessageId[], closing: OrderClosing) => Promise<Result<ReadonlySet<ChatMessageId>, Failure>>;
  /** The messages among these with a seller's choice that is not undone. */
  findResolvedMessageIds: (chatIds: readonly ChatId[], messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlySet<ChatMessageId>, Failure>>;
  /** Absent for a client that does not show what Yoyos asked. */
  askedByYoyos?: AskedByYoyosReads;
}>;

export type MessageQuestions = Readonly<{ messageId: ChatMessageId; questions: readonly SuggestedQuestion[];
  /** The positions of the questions Yoyos already asked. */
  asked?: readonly number[] }>;

const maxMessages = 100;

/** The open suggested questions of the messages a chat view shows: batched reads by key, and only messages that have some are returned. */
export async function findOpenQuestions(messageIds: readonly ChatMessageId[], deps: FindOpenQuestionsDependencies): Promise<Result<readonly MessageQuestions[], FindOpenQuestionsError>> {
  if (messageIds.length < 1 || messageIds.length > maxMessages) return err({ code: "INVALID_INPUT", message: "Between 1 and 100 message ids are required" });
  const outcomes = await deps.findOutcomes(messageIds);
  if (!outcomes.success) return outcomes;
  const withQuestions = outcomes.data.filter((stored) => stored.outcomes.some((outcome) => outcome.kind === "questions"));
  if (withQuestions.length === 0) return ok([]);
  const ids = withQuestions.map((stored) => stored.messageId);
  const chats = await deps.findMessageChats(ids);
  if (!chats.success) return chats;
  const chatIds = [...new Set(chats.data.values())];
  const closing = await deps.findOrderClosing();
  if (!closing.success) return closing;
  const states = await deps.findChatQuestionStates(chatIds, closing.data);
  if (!states.success) return states;
  const unrecognized = await deps.findUnrecognizedMessageIds(chatIds, ids, closing.data);
  if (!unrecognized.success) return unrecognized;
  const resolved = await deps.findResolvedMessageIds(chatIds, ids);
  if (!resolved.success) return resolved;
  const orderIds = [...new Set(withQuestions.flatMap((stored) => namedOrderIds(stored.outcomes)))];
  const orders = orderIds.length > 0 ? await deps.findOrderQuestionFacts(orderIds, closing.data) : ok(new Map<OrderId, OrderQuestionFacts>());
  if (!orders.success) return orders;

  const asked = await askedProducts(chatIds, deps.askedByYoyos);
  if (!asked.success) return asked;

  const result: MessageQuestions[] = [];
  for (const stored of withQuestions) {
    const chatId = chats.data.get(stored.messageId);
    if (!chatId) continue;
    const state = states.data.get(chatId);
    const questions = openQuestionsOf(stored.outcomes, {
      readAt: stored.readAt,
      alivePendingIds: new Set(state?.pendingIds ?? []),
      lastRequestAt: state?.lastRequestAt ?? null,
      orders: orders.data,
      unrecognizedAlive: unrecognized.data.has(stored.messageId),
      resolved: resolved.data.has(stored.messageId),
    });
    if (questions.length === 0) continue;
    const pending = asked.data.get(chatId);
    const positions = pending && namedPendingIds(stored.outcomes).includes(pending.id)
      ? questions.flatMap((question, position) => (questions.length === 1 && namedPendingIds(stored.outcomes).length === 1) || isAbout(question, pending.products) ? [position] : []) : [];
    result.push({ messageId: stored.messageId, questions, ...positions.length > 0 ? { asked: positions } : {} });
  }
  return ok(result);
}

type AskedPending = Readonly<{ id: ChatPendingId; products: readonly string[] }>;

/** Per chat, the pending Yoyos asked with the names of its products: a stored question names products, not pendings. */
async function askedProducts(chatIds: readonly ChatId[], reads: AskedByYoyosReads | undefined): Promise<Result<ReadonlyMap<ChatId, AskedPending>, Failure>> {
  const result = new Map<ChatId, AskedPending>();
  if (!reads) return ok(result);
  const asked = await reads.find(chatIds);
  if (!asked.success) return asked;
  for (const [chatId, pendingId] of asked.data) {
    const pendings = await reads.findChatPendings(chatId);
    if (!pendings.success) return pendings;
    const subject = recognizedPendings(pendings.data.pendings).find((pending) => pending.id === pendingId)?.subject;
    if (!subject) continue;
    const names = await reads.findProductNames(subject.kind === "variant" ? [subject.productId] : subject.candidates);
    if (!names.success) return names;
    result.set(chatId, { id: pendingId, products: [...names.data.values()].map((product) => product.name) });
  }
  return ok(result);
}

function isAbout(question: SuggestedQuestion, products: readonly string[]): boolean {
  if ("product" in question) return products.length === 1 && question.product === products[0];
  return "products" in question && products.length > 1 && products.every((name) => question.products.includes(name));
}
