import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { DeductionOutcome, ServeOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { ProductStockIncreased } from "@core/src/features/products/application/events";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { TeamNoticeId } from "@core/src/features/orders/domain/team-notice";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { EventBusError } from "@core/src/shared/events/application/contracts";

/** `userId` is the seller who cancelled: the restoration's movements record it. */
export type OrderCancelled = Readonly<{ orderId: OrderId; companyId: CompanyId; userId: UserId }>;
/** A message was read and its outcomes call for a notice to the seller who registered it. */
export type ChatMessageProcessed = Readonly<{ companyId: CompanyId; messageId: ChatMessageId }>;
/** A buyer reported a payment: it is matched against the read payments of the seller's phone. */
export type PaymentReported = Readonly<{ companyId: CompanyId; orderId: OrderId; paymentId: PaymentId }>;
/** A team notice was recorded: it is sent after the commit. */
export type TeamNoticeDue = Readonly<{ companyId: CompanyId; noticeId: TeamNoticeId }>;
/** An order's document request became due: it is issued after the commit. */
export type OrderDocumentDue = Readonly<{ companyId: CompanyId; orderId: OrderId }>;
declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { order_cancelled: OrderCancelled; chat_message_processed: ChatMessageProcessed; payment_reported: PaymentReported; team_notice_due: TeamNoticeDue; order_document_due: OrderDocumentDue }
}
export type PublishOrderCancelled = (payload: OrderCancelled) => Promise<Result<void, EventBusError>>;
export type PublishPaymentReported = (payload: PaymentReported) => Promise<Result<void, EventBusError>>;
export type PublishChatMessageProcessed = (payload: ChatMessageProcessed) => Promise<Result<void, EventBusError>>;
export type PublishTeamNoticeDue = (payload: TeamNoticeDue) => Promise<Result<void, EventBusError>>;

/** In-transaction events (see docs/event-bus.md): the handler runs inside the producer's transaction and its outcome comes back to the producer. */
export type PaymentConfirmed = Readonly<{ companyId: CompanyId; orderId: OrderId; paymentId: PaymentId }>;
export type OrderDeliveryChanged = Readonly<{ companyId: CompanyId; orderId: OrderId }>;
/** `userId` is who edited the order: the units the edit takes or returns record it. null when a buyer's message that no user uploaded made the edit. */
export type OrderEdited = Readonly<{ companyId: CompanyId; orderId: OrderId; userId: UserId | null }>;
export type OrderStockDeductionOverdue = Readonly<{ companyId: CompanyId; orderId: OrderId }>;
declare module "@core/src/shared/events/application/in-transaction-events" {
  interface InTransactionEvents {
    payment_confirmed: { payload: PaymentConfirmed; outcome: DeductionOutcome };
    order_delivery_changed: { payload: OrderDeliveryChanged; outcome: DeductionOutcome };
    order_edited: { payload: OrderEdited; outcome: DeductionOutcome };
    order_stock_deduction_overdue: { payload: OrderStockDeductionOverdue; outcome: DeductionOutcome };
    product_stock_increased: { payload: ProductStockIncreased; outcome: ServeOutcome };
  }
}
