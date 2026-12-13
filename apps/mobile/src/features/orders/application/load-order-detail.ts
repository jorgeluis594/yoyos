import type { OrderAggregateResponse, OrderPaymentMethodsResponse } from "@shared/contracts/orders";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderRequestError } from "@mobile/features/orders/application/order-operations";

/** The method each payment was recorded with, by payment id; a payment without a method has a null name. */
export type PaymentNames = ReadonlyMap<string, Readonly<{ kind: "digital_wallet" | "bank_transfer" | "cash"; name: string | null }>>;
export type OrderDetail = Readonly<{ order: OrderAggregateResponse; names: PaymentNames | null }>;

export const paymentNamesOf = (response: OrderPaymentMethodsResponse): PaymentNames =>
  new Map(response.payments.map(payment => [payment.paymentId, { kind: payment.kind, name: payment.paymentMethod?.name ?? null }]));

type Api = Readonly<{
  getAggregate: (id: string) => Promise<Result<OrderAggregateResponse, OrderRequestError>>;
  getPaymentMethods: (id: string) => Promise<Result<OrderPaymentMethodsResponse, OrderRequestError>>;
}>;

/**
 * The order and the names of its payments, requested together. A names failure gives `names: null` and never fails
 * the load: rows then show the labels the aggregate allows.
 */
export function createLoadOrderDetail(api: Api) {
  return async (orderId: string): Promise<Result<OrderDetail, OrderRequestError>> => {
    const [aggregate, names] = await Promise.all([api.getAggregate(orderId), api.getPaymentMethods(orderId)]);
    if (!aggregate.success) return aggregate;
    return ok({ order: aggregate.data, names: names.success ? paymentNamesOf(names.data) : null });
  };
}
