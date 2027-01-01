import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type OrderClosingAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;

export type GetOrderClosingError = PersistenceError | InvalidStoredData;
export type ChangeOrderClosingError = PersistenceError;

export async function getOrderClosing(_access: OrderClosingAccess,
  deps: Readonly<{ findOrderClosing: () => Promise<Result<OrderClosing, GetOrderClosingError>> }>): Promise<Result<OrderClosing, GetOrderClosingError>> {
  return deps.findOrderClosing();
}

/** Saving the stored value again succeeds and changes nothing. It touches no order. */
export async function changeOrderClosing(input: Readonly<{ closing: OrderClosing }>, _access: OrderClosingAccess,
  deps: Readonly<{ saveOrderClosing: (closing: OrderClosing) => Promise<Result<Readonly<{ changed: boolean }>, PersistenceError>> }>):
  Promise<Result<Readonly<{ closing: OrderClosing; changed: boolean }>, ChangeOrderClosingError>> {
  const saved = await deps.saveOrderClosing(input.closing);
  return saved.success ? ok({ closing: input.closing, changed: saved.data.changed }) : err(saved.error);
}
