import { ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import { orderStateMachine, type OrderAggregate, type OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";

/** What the seller and the buyer are told about the money of an order. A receipt to review wins; a rejected or voided payment counts as none. */
export type PaymentStanding =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "to_review" }>
  | Readonly<{ kind: "confirmed"; paid: Money; balance: Money }>;

export function paymentStandingOf(order: OrderAggregate): Result<PaymentStanding, OrderDomainError> {
  if (order.payments.some((payment) => payment.status === "reported")) return ok({ kind: "to_review" });
  if (!order.payments.some((payment) => payment.status === "confirmed")) return ok({ kind: "none" });
  const summary = orderStateMachine.getPaymentSummary(order);
  return summary.success ? ok({ kind: "confirmed", paid: summary.data.paidAmount, balance: summary.data.balanceDue }) : summary;
}
