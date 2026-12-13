import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { CurrentOrderCustomer } from "@core/src/features/orders/domain/order-customer";

type ReadOrderCustomerError = Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
type FindOrderCustomer = (id: OrderId, companyId: CompanyId) =>
  Promise<Result<Readonly<{ customer: CurrentOrderCustomer | null }> | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;

/** The customer the order is tied to now, in one query. `{ customer: null }` when the order has none. */
export async function readOrderCustomer(input: Readonly<{ orderId: OrderId }>, access: OrderAccess, findOrderCustomer: FindOrderCustomer):
  Promise<Result<Readonly<{ customer: CurrentOrderCustomer | null }>, ReadOrderCustomerError>> {
  if (!z.uuid().safeParse(input.orderId).success) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const found = await findOrderCustomer(input.orderId, access.companyId);
  if (!found.success) return found;
  return found.data ? ok(found.data) : err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
}
