import { Prisma } from "@prisma/client";
import { ok, err } from "@shared/functional";
import type { Result } from "@shared/result";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { bindCompanyToRequest, bindRequestOperation, log } from "@core/src/shared/infrastructure/logger";
import { findOrderAggregate, findOrderForUpdate } from "@core/src/features/orders/infrastructure/order-repository";
import type { CheckoutAccess, CheckoutError, CheckoutOrder, ConfirmedBuyer, OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

const failure = (cause: unknown, event: string): Result<never, CheckoutError> => {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError)) throw cause;
  log.error({ event, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Checkout persistence failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Checkout persistence is unavailable" });
};

async function readCheckout(access: CheckoutAccess, lock: boolean): Promise<Result<(CheckoutOrder & OrderAggregate) | null, CheckoutError>> {
  const result = await (lock ? findOrderForUpdate : findOrderAggregate)(access.orderId, access.companyId);
  if (!result.success) return err({ code: result.error.code === "INVALID_ORDER" ? "INVALID_CHECKOUT" : "PERSISTENCE_UNAVAILABLE", message: "Unable to read checkout" });
  if (!result.data) return ok(null);
  const order = result.data;
  if (order.checkoutEnabledAt) {
    bindCompanyToRequest(order.companyId);
    bindRequestOperation({ orderNumber: order.number });
  }
  try {
    const company = await prisma.company.findUniqueOrThrow({ where: { id: order.companyId }, select: { name: true } });
    return ok({ ...order, companyName: company.name });
  } catch (cause) { return failure(cause, "unable_to_load_order_aggregate"); }
}

export const findCheckoutOrder = (access: CheckoutAccess) => readCheckout(access, false);
export const findCheckoutOrderForUpdate = (access: CheckoutAccess) => readCheckout(access, true);

export async function saveCheckoutBuyer(access: CheckoutAccess, buyer: ConfirmedBuyer): Promise<Result<null, CheckoutError>> {
  requireActiveTransaction(access.companyId);
  try {
    await prisma.orderBuyer.upsert({ where: { companyId_orderId: access },
      create: { ...access, ...buyer }, update: { name: buyer.name, phone: buyer.phone, contactId: buyer.contactId } });
    return ok(null);
  } catch (cause) { return failure(cause, "unable_to_save_order_buyer"); }
}

export async function saveCheckoutConfirmed(access: CheckoutAccess, at: Date): Promise<Result<null, CheckoutError>> {
  requireActiveTransaction(access.companyId);
  try {
    await prisma.order.update({ where: { companyId_id: { companyId: access.companyId, id: access.orderId } }, data: { checkoutConfirmedAt: at } });
    return ok(null);
  } catch (cause) { return failure(cause, "unable_to_save_checkout_confirmation"); }
}

/**
 * The state of a checkout by one primary-key read of its enable, confirmation and cancellation fields: the public lookup never loads the order.
 * A missing order, or one of another company, is `null`.
 */
export async function findCheckoutState(access: CheckoutAccess): Promise<Result<Readonly<{ state: "pending" | "confirmed" | "cancelled" | "not_enabled"; number: OrderNumber }> | null, CheckoutError>> {
  try {
    const row = await prisma.order.findUnique({ where: { companyId_id: { companyId: access.companyId, id: access.orderId } },
      select: { number: true, checkoutEnabledAt: true, checkoutConfirmedAt: true, cancelledAt: true } });
    if (!row) return ok(null);
    const state = row.cancelledAt ? "cancelled" : !row.checkoutEnabledAt ? "not_enabled" : row.checkoutConfirmedAt ? "confirmed" : "pending";
    return ok({ state, number: Number(row.number) as OrderNumber });
  } catch (cause) { return failure(cause, "unable_to_find_checkout_state"); }
}
