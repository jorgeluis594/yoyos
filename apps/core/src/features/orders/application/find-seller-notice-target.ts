import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import { noticeOfDecision, orderNoticeTarget, sellerNoticeTarget, type SellerNoticeTarget } from "@core/src/features/orders/domain/seller-notice";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type FindSellerNoticeTargetError = Failure | Readonly<{ code: "NOTICE_NOT_FOUND"; message: string }>;

export type FindSellerNoticeTargetDependencies = Readonly<{
  findNoticeState: (messageId: ChatMessageId) => Promise<Result<Readonly<{ outcomes: ChatMessageOutcomes; decision?: NoticeDecision | null }> | null, Failure>>;
  orderExists: (id: OrderId) => Promise<Result<boolean, Failure>>;
}>;

const notFound = err({ code: "NOTICE_NOT_FOUND" as const, message: "Notice not found" });

/** Where a tapped notice opens: the order of an order notice, otherwise the message. Another company's message and a deleted order are not found. */
export async function findSellerNoticeTarget(
  messageId: ChatMessageId,
  deps: FindSellerNoticeTargetDependencies,
): Promise<Result<SellerNoticeTarget, FindSellerNoticeTargetError>> {
  const stored = await deps.findNoticeState(messageId);
  if (!stored.success) return stored;
  if (!stored.data) return notFound;
  const { outcomes, decision = null } = stored.data;
  const notice = noticeOfDecision(outcomes, decision);
  const decided = notice ? sellerNoticeTarget(notice) : null;
  // Only an order push asks here, and it may have left before its message was decided otherwise: it still opens the order.
  const target = decided?.kind !== "order" && decision ? orderNoticeTarget(outcomes) ?? decided : decided;
  if (!target) return notFound;
  if (target.kind === "message") return ok(target);
  const exists = await deps.orderExists(target.orderId);
  if (!exists.success) return exists;
  return exists.data ? ok(target) : notFound;
}
