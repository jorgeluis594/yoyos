import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parseBuyer, type CheckoutAccess, type CheckoutError, type CheckoutOrder } from "@core/src/features/orders/domain/checkout";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { PublishPaymentReported } from "@core/src/features/orders/application/events";

export type CompletedTakenOrder = Readonly<{ confirmed: boolean; reportsPublished: number }>;
export type CompleteTakenOrderDependencies = Readonly<{
  transaction: <T>(companyId: CheckoutAccess["companyId"], work: () => Promise<Result<T, CheckoutError>>) => Promise<Result<T, CheckoutError>>;
  findOrderForUpdate: (access: CheckoutAccess) => Promise<Result<(CheckoutOrder & OrderAggregate) | null, CheckoutError>>;
  saveEnabled: (access: CheckoutAccess, at: Date) => Promise<Result<null, CheckoutError>>;
  saveConfirmed: (access: CheckoutAccess, at: Date) => Promise<Result<null, CheckoutError>>;
  publishPaymentReported: PublishPaymentReported;
  clock: () => Date;
}>;

/**
 * Decides when an order taken in a chat counts as confirmed by the buyer (delivery, name, phone and a payment) and when its chat reports can be
 * compared (delivery and name), whoever completed it. Idempotent: the matcher ignores a decided or noticed report.
 */
export async function completeTakenOrder(access: CheckoutAccess, deps: CompleteTakenOrderDependencies): Promise<Result<CompletedTakenOrder, CheckoutError>> {
  const completed = await deps.transaction(access.companyId, async () => {
    const found = await deps.findOrderForUpdate(access);
    if (!found.success) return found;
    const order = found.data;
    if (!order || order.cancelled) return ok({ confirmed: false, reports: [] });
    const reports = order.delivery && order.buyer?.name?.trim()
      ? order.payments.filter((payment) => payment.status === "reported" && payment.data.capture !== undefined).map((payment) => payment.id) : [];
    const confirmed = !order.checkoutConfirmedAt && order.delivery !== null && parseBuyer({ name: order.buyer?.name, phone: order.buyer?.phone }).success &&
      order.payments.some((payment) => payment.status === "reported" || payment.status === "confirmed");
    if (confirmed) {
      const now = deps.clock();
      if (!order.checkoutEnabledAt) {
        const enabled = await deps.saveEnabled(access, now);
        if (!enabled.success) return enabled;
      }
      const saved = await deps.saveConfirmed(access, now);
      if (!saved.success) return saved;
    }
    return ok({ confirmed, reports });
  });
  if (!completed.success) return completed;
  for (const paymentId of completed.data.reports) {
    const published = await deps.publishPaymentReported({ companyId: access.companyId, orderId: access.orderId, paymentId });
    // The caller retries, and repeating the whole use case is safe.
    if (!published.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: published.error.message });
  }
  return ok({ confirmed: completed.data.confirmed, reportsPublished: completed.data.reports.length });
}
