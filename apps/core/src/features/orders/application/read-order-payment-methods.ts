import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { PaymentKind, PaymentMethodId } from "@core/src/features/orders/domain/payment";

type ReadPaymentMethodsError = Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type PaymentMethodNameLine = Readonly<{ paymentId: PaymentId; kind: PaymentKind; paymentMethod: Readonly<{ id: PaymentMethodId; name: string }> | null }>;
type FindPaymentMethodNames = (id: OrderId, companyId: CompanyId) =>
  Promise<Result<readonly PaymentMethodNameLine[] | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;

/** The real kind and copied method name of each confirmed or voided payment, in one query that does not load the aggregate. */
export async function readOrderPaymentMethods(input: Readonly<{ orderId: OrderId }>, access: OrderAccess,
  findPaymentMethodNames: FindPaymentMethodNames): Promise<Result<readonly PaymentMethodNameLine[], ReadPaymentMethodsError>> {
  if (!z.uuid().safeParse(input.orderId).success) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const found = await findPaymentMethodNames(input.orderId, access.companyId);
  if (!found.success) return found;
  return found.data ? ok(found.data) : err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
}
