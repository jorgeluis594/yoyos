import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ChargedSale, InStoreSaleAccess } from "@core/src/features/in-store-sales/application/charge-in-store-sale";

type ReadError = Readonly<{ code: "ORDER_NOT_FOUND" | "INVALID_ORDER" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The recorded sale of an order id, for verifying a lost answer; `null` when there is none or the order is not an in-store sale. */
export async function readInStoreSale(input: Readonly<{ orderId: OrderId }>, access: InStoreSaleAccess,
  deps: Readonly<{ findOrder: (id: OrderId, access: InStoreSaleAccess) => Promise<Result<OrderAggregate, ReadError>> }>): Promise<Result<ChargedSale | null, ReadError>> {
  const found = await deps.findOrder(input.orderId, access);
  if (!found.success) return found.error.code === "ORDER_NOT_FOUND" ? ok(null) : err(found.error);
  const { id, number, total, inStore } = found.data;
  return ok(inStore ? { orderId: id, number, total } : null);
}
