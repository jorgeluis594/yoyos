import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ReceptionDoubtReason } from "@core/src/features/orders/domain/reception";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

function unavailable(event: string, cause: unknown, message: string) {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
}

/** Paid in part or whole and neither delivered nor cancelled. */
const waits = (chatId: ChatId) => ({ chatId, cancelled: false, deliveryStatus: { not: "delivered" }, payments: { some: { status: "confirmed" } } });

export async function findOrdersAwaitingDelivery(chatId: ChatId): Promise<Result<readonly OrderId[], PersistenceError>> {
  try {
    const rows = await prisma.order.findMany({ where: { companyId: getCompanyId(), ...waits(chatId) }, select: { id: true } });
    return ok(rows.map(({ id }) => id as OrderId));
  } catch (cause) {
    return unavailable("unable_to_find_orders_awaiting_delivery", cause, "Unable to read the orders that wait for delivery");
  }
}

export type ReceptionCandidate = Readonly<{ id: OrderId; number: number }>;

/**
 * The orders a reception is decided over, in `id` order, which is the order they are locked in: the chat's that wait, and the ones of the
 * chat or of the contact's customer delivered since `since`, counter sales aside.
 */
export async function findReceptionCandidates(chatId: ChatId, contactId: ContactId, since: Date): Promise<Result<readonly ReceptionCandidate[], PersistenceError>> {
  try {
    const companyId = getCompanyId();
    const contact = await prisma.contact.findFirst({ where: { companyId, id: contactId }, select: { customerId: true } });
    const ofBuyer = [{ chatId }, ...(contact?.customerId ? [{ customerId: contact.customerId }] : [])];
    const rows = await prisma.order.findMany({ where: { companyId, OR: [waits(chatId),
      { cancelled: false, deliveryStatus: "delivered", deliveredAt: { gte: since }, registerShiftId: null, OR: ofBuyer }] },
    select: { id: true, number: true }, orderBy: { id: "asc" } });
    return ok(rows.map(({ id, number }) => ({ id: id as OrderId, number: Number(number) })));
  } catch (cause) {
    return unavailable("unable_to_find_reception_orders", cause, "Unable to read the orders of the buyer");
  }
}

/** Remembers that the seller was told this doubt; false when they already were. The order is locked by the caller. */
export async function addToldDoubt(orderId: OrderId, reason: ReceptionDoubtReason): Promise<Result<boolean, PersistenceError>> {
  try {
    const { count } = await prisma.order.updateMany({ where: { companyId: getCompanyId(), id: orderId, NOT: { toldDoubts: { has: reason } } },
      data: { toldDoubts: { push: reason } } });
    return ok(count === 1);
  } catch (cause) {
    return unavailable("unable_to_save_told_doubt", cause, "Unable to save the doubt of the order");
  }
}

export async function saveDeliveredMessage(orderId: OrderId, messageId: ChatMessageId): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.order.updateMany({ where: { companyId: getCompanyId(), id: orderId }, data: { deliveredMessageId: messageId } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_delivered_message", cause, "Unable to save the message of the delivery");
  }
}
