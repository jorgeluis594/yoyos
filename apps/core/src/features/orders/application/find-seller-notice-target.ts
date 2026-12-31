import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import { noticeOfDecision, orderNoticeTarget, sellerNoticeTarget, type SellerNoticeTarget } from "@core/src/features/orders/domain/seller-notice";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type FindSellerNoticeTargetError = Failure | Readonly<{ code: "NOTICE_NOT_FOUND"; message: string }>;

export type FindSellerNoticeTargetDependencies = Readonly<{
  findNoticeState: (messageId: ChatMessageId) => Promise<Result<Readonly<{ outcomes: ChatMessageOutcomes; decision?: NoticeDecision | null }> | null, Failure>>;
  orderExists: (id: OrderId) => Promise<Result<boolean, Failure>>;
  /** The chat of a message the provider brought; null for a phone message. */
  findProviderMessageChat: (messageId: ChatMessageId) => Promise<Result<ChatId | null, Failure>>;
  findOpenChatOrder: (chatId: ChatId) => Promise<Result<OrderId | null, Failure>>;
}>;

export type TappedNoticeTarget = SellerNoticeTarget | Readonly<{ kind: "customer_message" }>;

const notFound = err({ code: "NOTICE_NOT_FOUND" as const, message: "Notice not found" });

/**
 * Where a tapped notice opens: the order of an order notice, otherwise the message. Another company's message and a deleted order are not found.
 * The chat of a provider message is on no phone, so instead of the message it opens the chat's open order, or else the customer message.
 */
export async function findSellerNoticeTarget(
  messageId: ChatMessageId,
  deps: FindSellerNoticeTargetDependencies,
): Promise<Result<TappedNoticeTarget, FindSellerNoticeTargetError>> {
  const stored = await deps.findNoticeState(messageId);
  if (!stored.success) return stored;
  if (!stored.data) return notFound;
  const { outcomes, decision = null } = stored.data;
  const notice = noticeOfDecision(outcomes, decision);
  const decided = notice ? sellerNoticeTarget(notice) : null;
  // Only an order push asks here, and it may have left before its message was decided otherwise: it still opens the order.
  const target = decided?.kind !== "order" && decision ? orderNoticeTarget(outcomes) ?? decided : decided;
  if (!target) return notFound;
  if (target.kind === "message") return messageTarget(messageId, deps);
  const exists = await deps.orderExists(target.orderId);
  if (!exists.success) return exists;
  return exists.data ? ok(target) : notFound;
}

async function messageTarget(messageId: ChatMessageId, deps: FindSellerNoticeTargetDependencies): Promise<Result<TappedNoticeTarget, Failure>> {
  const chat = await deps.findProviderMessageChat(messageId);
  if (!chat.success) return chat;
  if (!chat.data) return ok({ kind: "message" });
  const open = await deps.findOpenChatOrder(chat.data);
  if (!open.success) return open;
  return ok(open.data ? { kind: "order", orderId: open.data } : { kind: "customer_message" });
}
