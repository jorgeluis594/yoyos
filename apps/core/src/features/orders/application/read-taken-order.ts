import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { orderStateMachine, type OrderAggregate, type OrderDomainError, type PaymentSummary } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";

export type TakenOrder = Readonly<{ order: OrderAggregate; payment: PaymentSummary }>;
export type ReadTakenOrderError = OrderDomainError | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "INVALID_ORDER"; message: string }>;

/** The order of a taking as it is now, with what is paid of it; `null` when the company has no such order. */
export async function readTakenOrder(orderId: OrderId, access: Readonly<{ companyId: CompanyId }>, deps: Readonly<{
  findOrder: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, ReadTakenOrderError>>;
}>): Promise<Result<TakenOrder | null, ReadTakenOrderError>> {
  const found = await deps.findOrder(orderId, access.companyId);
  if (!found.success || !found.data) return found.success ? ok(null) : found;
  const payment = orderStateMachine.getPaymentSummary(found.data);
  return payment.success ? ok({ order: found.data, payment: payment.data }) : payment;
}
