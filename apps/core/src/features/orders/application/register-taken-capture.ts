import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { orderStateMachine, type OrderAggregate, type OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import { reportOfPayment, reportPayment, type ImageId, type Payment, type PaymentError, type ReportedCapture } from "@core/src/features/orders/domain/payment";
import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

export type RegisterTakenCaptureInput = Readonly<{ orderId: OrderId; messageId: ChatMessageId; receiptImageId: ImageId; capture: ReportedCapture }>;
export type RegisteredTakenCapture = Readonly<{ kind: "registered" | "repeated"; order: OrderAggregate }>;
export type RegisterTakenCaptureError = OrderDomainError | PaymentError | Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type RegisterTakenCaptureDependencies = Readonly<{
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, RegisterTakenCaptureError>>;
  savePayment: (payment: Payment, companyId: CompanyId) => Promise<Result<null, RegisterTakenCaptureError>>;
  clock: () => Date;
}>;

/** The same capture: the same image, or the same operation number when both have one. */
function isSameCapture(known: ReportedCapture, capture: ReportedCapture) {
  return known.contentHash === capture.contentHash || (capture.operationNumber !== null && known.operationNumber === capture.operationNumber);
}

/**
 * Registers a capture sent in the chat as a reported payment, without asking for a confirmed checkout. It runs inside the transaction of the message's
 * outcome with the order locked. The payment takes the id of the message, so a repeated job cannot create another. It publishes nothing.
 */
export async function registerTakenCapture(input: RegisterTakenCaptureInput, access: Readonly<{ companyId: CompanyId }>,
  deps: RegisterTakenCaptureDependencies): Promise<Result<RegisteredTakenCapture, RegisterTakenCaptureError>> {
  const found = await deps.findOrderForUpdate(input.orderId, access.companyId);
  if (!found.success) return found;
  const order = found.data;
  if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
  const paymentId = input.messageId as string as PaymentId;
  const repeated = order.payments.some((payment) => {
    const known = reportOfPayment(payment)?.capture;
    return payment.id === paymentId || (known !== undefined && isSameCapture(known, input.capture));
  });
  if (repeated) return ok({ kind: "repeated", order });
  const reported = reportPayment({ id: paymentId, orderId: order.id, currency: order.total.currency, receiptImageId: input.receiptImageId,
    reportedAt: deps.clock(), capture: input.capture }, null);
  if (!reported.success) return reported;
  if (reported.data.status !== "reported") return err({ code: "INVALID_PAYMENT", message: "Invalid report" });
  const next = orderStateMachine.addReportedPayment(order, reported.data);
  if (!next.success) return next;
  const saved = await deps.savePayment(reported.data, access.companyId);
  return saved.success ? ok({ kind: "registered", order: next.data }) : saved;
}
