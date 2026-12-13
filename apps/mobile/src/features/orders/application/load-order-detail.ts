import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderRequestError } from "@mobile/features/orders/application/order-operations";

/** The method each payment was recorded with, by payment id; a payment without a method has a null name. */
export type PaymentNames = ReadonlyMap<string, Readonly<{ kind: "digital_wallet" | "bank_transfer" | "cash"; name: string | null }>>;
export type OrderDetail<Order> = Readonly<{ order: Order; names: PaymentNames | null }>;

type Api<Order> = Readonly<{
  getAggregate: (id: string) => Promise<Result<Order, OrderRequestError>>;
  getPaymentMethods: (id: string) => Promise<Result<PaymentNames, OrderRequestError>>;
}>;

/**
 * The order and the names of its payments, requested together. A names failure gives `names: null` and never fails
 * the load: rows then show the labels the aggregate allows.
 */
export function createLoadOrderDetail<Order>(api: Api<Order>) {
  return async (orderId: string): Promise<Result<OrderDetail<Order>, OrderRequestError>> => {
    const [aggregate, names] = await Promise.all([api.getAggregate(orderId), api.getPaymentMethods(orderId)]);
    if (!aggregate.success) return aggregate;
    return ok({ order: aggregate.data, names: names.success ? names.data : null });
  };
}
