import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { orderStateMachine, type OrderAggregate, type PaymentSummary } from "@core/src/features/orders/domain/order-state-machine";

export type OrderMarkKind = "created" | "changed";
export type OrderMark = Readonly<{ messageId: ChatMessageId; kind: OrderMarkKind; orderId: OrderId; number: OrderNumber }>;
export type OrderInProgress = Readonly<{ order: OrderAggregate; payment: PaymentSummary }>;
export type ChatOrders = Readonly<{ marks: readonly OrderMark[]; orderInProgress: OrderInProgress | null }>;
export type FindChatOrdersError = Readonly<{ code: "INVALID_INPUT" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type FindChatOrdersDependencies = Readonly<{
  /** The chat of each known message, by primary key. */
  findMessageChats: (messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, ChatId>, FindChatOrdersError>>;
  /** Marks of these messages: OrderMessage not undone with at least one OrderItemChange; `created` when the message wrote the order's lowest OrderItemChange.seq. */
  findOrderMarks: (messageIds: readonly ChatMessageId[]) => Promise<Result<readonly OrderMark[], FindChatOrdersError>>;
  /** The chat's most recently created order neither cancelled nor completed, or null. */
  findOrderInProgress: (chatId: ChatId) => Promise<Result<OrderAggregate | null, FindChatOrdersError>>;
}>;

const maxMessages = 100;
const empty: ChatOrders = { marks: [], orderInProgress: null };

/** The order marks of the messages a chat view shows and the chat's order in progress, inside the request's tenant transaction. */
export async function findChatOrders(messageIds: readonly ChatMessageId[], deps: FindChatOrdersDependencies): Promise<Result<ChatOrders, FindChatOrdersError>> {
  if (messageIds.length < 1 || messageIds.length > maxMessages) return err({ code: "INVALID_INPUT", message: "Between 1 and 100 message ids are required" });
  const chats = await deps.findMessageChats(messageIds);
  if (!chats.success) return chats;
  const chatIds = [...new Set(chats.data.values())];
  if (chatIds.length === 0) return ok(empty);
  if (chatIds.length > 1) return err({ code: "INVALID_INPUT", message: "Message ids must belong to one chat" });
  const [marks, inProgress] = await Promise.all([deps.findOrderMarks(messageIds), deps.findOrderInProgress(chatIds[0])]);
  if (!marks.success) return marks;
  if (!inProgress.success) return inProgress;
  if (!inProgress.data) return ok({ marks: marks.data, orderInProgress: null });
  const payment = orderStateMachine.getPaymentSummary(inProgress.data);
  if (!payment.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored order" });
  return ok({ marks: marks.data, orderInProgress: { order: inProgress.data, payment: payment.data } });
}
