import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ToldReceptionDoubt } from "@core/src/features/orders/domain/reception";
import { comparableDocument, type ToldShipmentDoubt } from "@core/src/features/orders/domain/shipment-voucher";
import type { VoucherCandidate, VoucherCourier, VoucherTaken } from "@core/src/features/orders/application/read-shipment-voucher";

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
export async function addToldDoubt(orderId: OrderId, reason: ToldReceptionDoubt | ToldShipmentDoubt): Promise<Result<boolean, PersistenceError>> {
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

/** The courier capabilities a voucher needs; `Courier` and its agencies are the catalog every company shares. */
export async function findCouriers(codes: readonly string[]): Promise<Result<readonly VoucherCourier[], PersistenceError>> {
  try {
    return ok(await prisma.courier.findMany({ where: { code: { in: [...codes] } }, select: { id: true, code: true, name: true } }));
  } catch (cause) {
    return unavailable("unable_to_find_voucher_couriers", cause, "Unable to read the couriers");
  }
}

export async function findCompanyCourierCodes(): Promise<Result<ReadonlyMap<string, string>, PersistenceError>> {
  try {
    const rows = await prisma.companyCourier.findMany({ where: { companyId: getCompanyId() }, select: { id: true, courier: { select: { code: true } } } });
    return ok(new Map(rows.map(({ id, courier }) => [id, courier.code])));
  } catch (cause) {
    return unavailable("unable_to_find_company_courier_codes", cause, "Unable to read the couriers of the company");
  }
}

export async function findCourierAgencies(courierId: string): Promise<Result<readonly Readonly<{ id: string; name: string }>[], PersistenceError>> {
  try {
    return ok(await prisma.deliveryAgency.findMany({ where: { courierId }, select: { id: true, name: true } }));
  } catch (cause) {
    return unavailable("unable_to_find_courier_agencies", cause, "Unable to read the agencies of the courier");
  }
}

/** The chat's orders that wait to be sent to an agency of these couriers. */
export async function findOrdersAwaitingVoucher(chatId: ChatId, courierIds: readonly string[]): Promise<Result<readonly VoucherCandidate[], PersistenceError>> {
  try {
    const companyId = getCompanyId();
    const rows = await prisma.$queryRaw<{ id: string; number: bigint }[]>`SELECT o."id", o."number" FROM "Order" o
      JOIN "CompanyCourier" c ON c."companyId" = o."companyId" AND c."id"::text = o."delivery" #>> '{courier,id}'
      WHERE o."companyId" = ${companyId}::uuid AND o."chatId" = ${chatId}::uuid AND NOT o."cancelled" AND o."deliveryStatus" = 'pending'
        AND o."delivery" ->> 'method' = 'agency' AND c."courierId"::text = ANY(${[...courierIds]})`;
    return ok(rows.map(({ id, number }) => ({ id: id as OrderId, number: Number(number) })));
  } catch (cause) {
    return unavailable("unable_to_find_orders_awaiting_voucher", cause, "Unable to read the orders that wait to be sent");
  }
}

/**
 * The orders a voucher is decided over, in `id` order, which is the order they are locked in: of the chat, of the contact's customer or with
 * this document of who collects, in-store sales aside, not cancelled, and not sent or marked without a voucher since `since`. Each origin is its own
 * query, so the ones of the chat and the customer use their index.
 */
export async function findVoucherCandidates(chatId: ChatId, contactId: ContactId, document: string | null, since: Date):
  Promise<Result<readonly VoucherCandidate[], PersistenceError>> {
  try {
    const companyId = getCompanyId();
    const contact = await prisma.contact.findFirst({ where: { companyId, id: contactId }, select: { customerId: true } });
    const open = Prisma.sql`"companyId" = ${companyId}::uuid AND NOT "cancelled" AND "registerShiftId" IS NULL AND ("deliveryStatus" = 'pending'
      OR ("voucherNumber" IS NULL AND COALESCE("shippedAt", "deliveredAt") >= (${since.toISOString()}::timestamptz AT TIME ZONE 'UTC')))`;
    const origins = [Prisma.sql`"chatId" = ${chatId}::uuid`,
      ...(contact?.customerId ? [Prisma.sql`"customerId" = ${contact.customerId}::uuid`] : []),
      // No index serves this one: row security keeps its functions out of any index condition. The expression is what finds a document written
      // with spaces or punctuation, as the decision compares it.
      ...(document ? [Prisma.sql`"delivery" ->> 'method' = 'agency'
        AND upper(regexp_replace("delivery" #>> '{recipient,identity,document}', '[^[:alnum:]]', '', 'g')) = ${comparableDocument(document)}`] : [])];
    const rows = await prisma.$queryRaw<{ id: string; number: bigint }[]>`${Prisma.join(
      origins.map((origin) => Prisma.sql`SELECT "id", "number" FROM "Order" WHERE ${origin} AND ${open}`), " UNION ")} ORDER BY "id"`;
    return ok(rows.map(({ id, number }) => ({ id: id as OrderId, number: Number(number) })));
  } catch (cause) {
    return unavailable("unable_to_find_voucher_orders", cause, "Unable to read the orders of the buyer");
  }
}

export async function isVoucherNumberUsed(courierId: string, number: string): Promise<Result<boolean, PersistenceError>> {
  try {
    return ok(await prisma.order.count({ where: { companyId: getCompanyId(), voucherCourierId: courierId, voucherNumber: number } }) > 0);
  } catch (cause) {
    return unavailable("unable_to_find_voucher_number", cause, "Unable to read the orders of the voucher");
  }
}

/** The unique index closes the race between two chats with the same voucher. */
export async function saveShipmentVoucher(orderId: OrderId, courierId: string, number: string): Promise<Result<null, PersistenceError | VoucherTaken>> {
  try {
    await prisma.order.updateMany({ where: { companyId: getCompanyId(), id: orderId }, data: { voucherCourierId: courierId, voucherNumber: number } });
    return ok(null);
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") return err({ code: "VOUCHER_TAKEN", message: "The voucher already marked an order" });
    if (!isPersistenceFailure(cause)) throw cause;
    // The error may quote the number, so it is not logged.
    log.error({ event: "unable_to_save_shipment_voucher", companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE" }, "unable_to_save_shipment_voucher");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the voucher of the order" });
  }
}
