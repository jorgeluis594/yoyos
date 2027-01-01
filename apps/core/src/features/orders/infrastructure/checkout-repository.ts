import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ok, err } from "@shared/functional";
import type { Result } from "@shared/result";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { bindCompanyToRequest, bindRequestOperation, log } from "@core/src/shared/infrastructure/logger";
import { findOrderAggregate, findOrderForUpdate } from "@core/src/features/orders/infrastructure/order-repository";
import type { CheckoutAccess, CheckoutCustomerData, CheckoutLastDelivery, CheckoutError, CheckoutOrder, ConfirmedBuyer, OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ContactId } from "@core/src/features/orders/domain/order";
import type { CustomerId, DocumentNumber } from "@core/src/features/customers/domain/customer";
import { customerDocumentTypes } from "@shared/customer-identity";
import type { OrderBilling } from "@shared/orders-billing";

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
    const customer = order.customerId ? await prisma.customer.findFirst({ where: { id: order.customerId, companyId: order.companyId },
      select: { name: true, phone: true, documentType: true, documentNumber: true } }) : null;
    // The customer's latest other order with a delivery: its home or agency delivery is the checkout's starting point.
    const previous = customer && order.customerId ? await prisma.order.findFirst({
      where: { companyId: order.companyId, customerId: order.customerId, id: { not: order.id }, cancelledAt: null, delivery: { not: Prisma.DbNull } },
      orderBy: { number: "desc" }, select: { delivery: true } }) : null;
    return ok({ ...order, companyName: company.name, customer: customer ? checkoutCustomer(customer, previous?.delivery ?? null) : null });
  } catch (cause) { return failure(cause, "unable_to_load_order_aggregate"); }
}

const recipientSchema = z.object({ identity: z.union([z.object({ kind: z.literal("document"), documentType: z.enum(customerDocumentTypes), document: z.string().min(1) }), z.object({ kind: z.string() })]) });
const previousDeliverySchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("home"), recipient: recipientSchema, destination: z.object({ districtCode: z.string().min(1), address: z.string().min(1) }) }),
  z.object({ method: z.literal("agency"), recipient: recipientSchema, destination: z.object({ districtCode: z.string().min(1) }), agency: z.object({ id: z.string().min(1) }) }),
]);

/** A store pickup, or a delivery that does not parse, leaves no starting point. */
function lastDelivery(stored: unknown): CheckoutLastDelivery | null {
  const parsed = previousDeliverySchema.safeParse(stored);
  if (!parsed.success) return null;
  const { identity } = parsed.data.recipient;
  const recipientDocument = "documentType" in identity ? { documentType: identity.documentType, document: identity.document } : null;
  return parsed.data.method === "home"
    ? { method: "home", districtCode: parsed.data.destination.districtCode, address: parsed.data.destination.address, recipientDocument }
    : { method: "agency", districtCode: parsed.data.destination.districtCode, agencyId: parsed.data.agency.id, recipientDocument };
}

function checkoutCustomer(row: Readonly<{ name: string | null; phone: string | null; documentType: string | null; documentNumber: string | null }>, previousDelivery: unknown): CheckoutCustomerData {
  const type = customerDocumentTypes.find((known) => known === row.documentType);
  const document = type && row.documentNumber ? { type, number: row.documentNumber as DocumentNumber } : null;
  return { name: row.name, phone: row.phone, document, lastDelivery: lastDelivery(previousDelivery) };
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

/** The link of an order confirmed in the chat, when it had none. */
export async function saveCheckoutEnabled(access: CheckoutAccess, at: Date): Promise<Result<null, CheckoutError>> {
  requireActiveTransaction(access.companyId);
  try {
    await prisma.order.update({ where: { companyId_id: { companyId: access.companyId, id: access.orderId } }, data: { checkoutEnabledAt: at } });
    return ok(null);
  } catch (cause) { return failure(cause, "unable_to_save_checkout_enabled"); }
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

/**
 * The customer writes of a confirmation. The order id is the checkout's access credential, so their failures are logged by the caller with the order
 * number and never here.
 */

/** The contact of the order's buyer, read without a lock (the contact is locked before the order). */
export async function findCheckoutContact(access: CheckoutAccess): Promise<Result<ContactId | null, CheckoutError>> {
  try {
    const row = await prisma.orderBuyer.findFirst({ where: { companyId: access.companyId, orderId: access.orderId }, select: { contactId: true } });
    return ok(row?.contactId ? row.contactId as ContactId : null);
  } catch (cause) { return failure(cause, "unable_to_find_checkout_contact"); }
}

/** Ties the order to its customer; the transaction holds the order lock. */
export async function saveCheckoutCustomer(access: CheckoutAccess, customerId: CustomerId): Promise<Result<null, CheckoutError>> {
  requireActiveTransaction(access.companyId);
  try {
    const updated = await prisma.order.updateMany({ where: { id: access.orderId, companyId: access.companyId }, data: { customerId } });
    if (updated.count === 1) return ok(null);
    log.error({ event: "checkout_customer_target_missing", companyId: access.companyId }, "checkout_customer_target_missing");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Order was not available for its customer" });
  } catch (cause) { return failure(cause, "unable_to_save_checkout_customer"); }
}

/** Sets or clears the order's billing data. */
export async function saveCheckoutBilling(access: CheckoutAccess, billing: OrderBilling | null): Promise<Result<null, CheckoutError>> {
  requireActiveTransaction(access.companyId);
  try {
    await prisma.order.updateMany({ where: { id: access.orderId, companyId: access.companyId }, data: { billing: billing === null ? Prisma.DbNull : billing } });
    return ok(null);
  } catch (cause) { return failure(cause, "unable_to_save_checkout_billing"); }
}
