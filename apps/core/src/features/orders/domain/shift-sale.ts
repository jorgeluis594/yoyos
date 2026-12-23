import type { Money } from "@shared/money";
import type { OrderId, UserId } from "@core/src/features/orders/domain/order";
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
