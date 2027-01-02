import { ok } from "@shared/functional";
import type { DispatchDate } from "@shared/dispatch-date";
import type { Result } from "@shared/result";
import type { CheckoutAccess, CheckoutError } from "@core/src/features/orders/domain/checkout";
import type { DispatchScheduleChange, OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

export type MoveDispatchDayDependencies = Readonly<{
  transaction: <T>(companyId: CheckoutAccess["companyId"], work: () => Promise<Result<T, CheckoutError>>) => Promise<Result<T, CheckoutError>>;
  findOrderForUpdate: (access: CheckoutAccess) => Promise<Result<OrderAggregate | null, CheckoutError>>;
  saveDispatchSchedule: (id: CheckoutAccess["orderId"], companyId: CheckoutAccess["companyId"], change: DispatchScheduleChange) => Promise<Result<unknown, CheckoutError>>;
}>;

/** Writes the day only if the order still has `from`, the one its taking saved: a day the seller set meanwhile is another value and stays. */
export async function moveDispatchDay(access: CheckoutAccess, from: DispatchDate, to: DispatchDate, deps: MoveDispatchDayDependencies):
  Promise<Result<boolean, CheckoutError>> {
  return deps.transaction(access.companyId, async () => {
    const found = await deps.findOrderForUpdate(access);
    if (!found.success) return found;
    const order = found.data;
    if (!order || order.cancelled || order.deliveryStatus !== "pending" || order.scheduledDispatchDate !== from) return ok(false);
    const saved = await deps.saveDispatchSchedule(access.orderId, access.companyId, { scheduledDispatchDate: to, deliveryTransitDays: order.deliveryTransitDays });
    return saved.success ? ok(true) : saved;
  });
}
