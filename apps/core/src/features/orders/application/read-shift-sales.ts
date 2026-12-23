import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { OrderId, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { PaymentKind, PaymentMethodId } from "@core/src/features/orders/domain/payment";

/**
 * What the confirmed payments of one order of a shift add up to for one method. A payment without a listed method, which an installed app
 * records when its list is empty, has `null` id and name.
 */
export type ShiftSale = Readonly<{
  orderId: OrderId;
  sellerId: UserId;
  method: Readonly<{ id: PaymentMethodId | null; name: string | null; kind: PaymentKind }>;
  amount: Money;
}>;

export type ShiftSalesFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** Oldest payment first, so the last row of a method carries its newest copied name. */
export type ReadShiftSales = (shiftId: RegisterShiftId) => Promise<Result<readonly ShiftSale[], ShiftSalesFailure>>;
