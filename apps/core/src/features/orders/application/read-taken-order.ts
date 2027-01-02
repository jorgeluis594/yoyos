import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { orderStateMachine, type OrderAggregate, type OrderDomainError, type PaymentSummary } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";

/** `deducting`: the stock is still to be taken out. `short`: it cannot be, and these products lack it. */
export type TakenOrderStock = Readonly<{ kind: "ready" | "deducting" }> | Readonly<{ kind: "short"; productIds: readonly ProductId[] }>;
export type TakenOrder = Readonly<{ order: OrderAggregate; payment: PaymentSummary; stock: TakenOrderStock }>;
export type ReadTakenOrderError = OrderDomainError | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "INVALID_ORDER"; message: string }>;

/** The order of a taking as it is now, with what is paid of it and its stock; `null` when the company has no such order. */
export async function readTakenOrder(orderId: OrderId, access: Readonly<{ companyId: CompanyId }>, deps: Readonly<{
  findOrder: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, ReadTakenOrderError>>;
  describeStock: (order: OrderAggregate) => Promise<Result<TakenOrderStock, ReadTakenOrderError>>;
}>): Promise<Result<TakenOrder | null, ReadTakenOrderError>> {
  const found = await deps.findOrder(orderId, access.companyId);
  if (!found.success || !found.data) return found.success ? ok(null) : found;
  const payment = orderStateMachine.getPaymentSummary(found.data);
  if (!payment.success) return payment;
  const stock = await deps.describeStock(found.data);
  return stock.success ? ok({ order: found.data, payment: payment.data, stock: stock.data }) : stock;
}
