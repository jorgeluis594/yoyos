import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { documentRequestStates, type DocumentRequest, type DocumentRequestSettlement } from "@core/src/features/orders/domain/document-request";
import { noticeDocumentKinds, notIssuedReasons, type SaleDocumentId } from "@core/src/features/orders/domain/team-notice";
import type { OrderId } from "@core/src/features/orders/domain/order";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

const storedRequest = z.object({
  id: z.uuid(), orderId: z.uuid(), state: z.enum(documentRequestStates), attended: z.boolean(),
  reason: z.enum(notIssuedReasons).nullable(), kind: z.enum(noticeDocumentKinds).nullable(), firstFailedAt: z.date().nullable(),
}).transform((row) => ({ ...row, id: row.id as SaleDocumentId, orderId: row.orderId as OrderId }));

const selected = { id: true, orderId: true, state: true, attended: true, reason: true, kind: true, firstFailedAt: true } as const;

function unavailable(event: string, cause: unknown, message: string, orderId?: string) {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: orderId === undefined ? undefined : getCompanyId(), orderId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
}

function parsed(row: unknown, orderId: OrderId): Result<DocumentRequest | null, InvalidStoredData> {
  if (!row) return ok(null);
  const request = storedRequest.safeParse(row);
  if (request.success) return ok(request.data);
  log.error({ event: "invalid_stored_document_request", companyId: getCompanyId(), orderId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_document_request");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored document request" });
}

export async function findDocumentRequest(orderId: OrderId): Promise<Result<DocumentRequest | null, PersistenceError | InvalidStoredData>> {
  try {
    return parsed(await prisma.orderDocumentRequest.findFirst({ where: { companyId: getCompanyId(), orderId }, select: selected }), orderId);
  } catch (cause) {
    return unavailable("unable_to_find_document_request", cause, "Unable to read the document request", orderId);
  }
}

/** The request under a row lock. The order is locked first. */
export async function lockDocumentRequest(orderId: OrderId): Promise<Result<DocumentRequest | null, PersistenceError | InvalidStoredData>> {
  requireActiveTransaction(getCompanyId());
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT id, "orderId", state, attended, reason, kind, "firstFailedAt" FROM "OrderDocumentRequest"
      WHERE "companyId" = ${getCompanyId()}::uuid AND "orderId" = ${orderId}::uuid FOR UPDATE`;
    return parsed(rows[0], orderId);
  } catch (cause) {
    return unavailable("unable_to_lock_document_request", cause, "Unable to lock the document request", orderId);
  }
}

/** False when the order already has a request. */
export async function insertDocumentRequest(request: Readonly<{ orderId: OrderId; state: "waiting" | "due"; attended: boolean; at: Date }>): Promise<Result<boolean, PersistenceError>> {
  try {
    const created = await prisma.orderDocumentRequest.createMany({ data: [{ companyId: getCompanyId(), id: randomUUID(), orderId: request.orderId,
      state: request.state, attended: request.attended, dueAt: request.state === "due" ? request.at : null }], skipDuplicates: true });
    return ok(created.count === 1);
  } catch (cause) {
    return unavailable("unable_to_save_document_request", cause, "Unable to save the document request", request.orderId);
  }
}

export async function markDocumentRequestDue(request: Readonly<{ orderId: OrderId; state: "due" | "skipped"; attended: boolean; at: Date }>): Promise<Result<boolean, PersistenceError>> {
  try {
    const { count } = await prisma.orderDocumentRequest.updateMany({ where: { companyId: getCompanyId(), orderId: request.orderId, state: "waiting" },
      data: { state: request.state, attended: request.attended, firstFailedAt: null,
        dueAt: request.state === "due" ? request.at : null, settledAt: request.state === "skipped" ? request.at : null } });
    return ok(count === 1);
  } catch (cause) {
    return unavailable("unable_to_save_document_request", cause, "Unable to save the document request", request.orderId);
  }
}

/** A due request leaves `due`. A `waiting` one starts over when it becomes due again. */
export async function settleDocumentRequest(orderId: OrderId, settlement: DocumentRequestSettlement, at: Date): Promise<Result<null, PersistenceError>> {
  try {
    const { count } = await prisma.orderDocumentRequest.updateMany({ where: { companyId: getCompanyId(), orderId, state: "due" },
      data: { state: settlement.state, dueAt: null, settledAt: settlement.state === "waiting" ? null : at,
        ...(settlement.state === "waiting" ? { firstFailedAt: null } : {}),
        ...(settlement.state === "not_issued" ? { reason: settlement.reason, kind: settlement.kind } : {}) } });
    if (count !== 1) throw new Error("Locked document request was not due");
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_settle_document_request", cause, "Unable to settle the document request", orderId);
  }
}

/** After a technical failure: the request stays due, for later. */
export async function deferDocumentRequest(orderId: OrderId, change: Readonly<{ firstFailedAt: Date; dueAt: Date }>): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.orderDocumentRequest.updateMany({ where: { companyId: getCompanyId(), orderId, state: "due" }, data: change });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_defer_document_request", cause, "Unable to defer the document request", orderId);
  }
}

/** The orders of the company whose request is due, oldest first. */
export async function listDueDocumentOrderIds(now: Date, limit: number): Promise<Result<readonly OrderId[], PersistenceError>> {
  try {
    const rows = await prisma.orderDocumentRequest.findMany({ where: { companyId: getCompanyId(), state: "due", dueAt: { lte: now } },
      orderBy: [{ dueAt: "asc" }, { id: "asc" }], take: limit, select: { orderId: true } });
    return ok(rows.map((row) => row.orderId as OrderId));
  } catch (cause) {
    return unavailable("unable_to_list_due_documents", cause, "Unable to list the due documents");
  }
}

/** Company ids only, read outside any company through a `SECURITY DEFINER` function. */
export async function listCompaniesWithDueDocuments(now: Date): Promise<Result<readonly CompanyId[], PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<Array<{ companyId: string }>>`SELECT t AS "companyId" FROM public.orders_companies_with_due_documents(${now}::timestamptz) AS t`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    return unavailable("unable_to_list_companies_with_due_documents", cause, "Unable to list the companies with due documents");
  }
}

/** Whether the order was sold in the store: its voucher is handed over at the counter. */
export async function isInStoreOrder(orderId: OrderId): Promise<Result<boolean, PersistenceError>> {
  try {
    const row = await prisma.order.findFirst({ where: { companyId: getCompanyId(), id: orderId }, select: { registerShiftId: true } });
    return ok(row !== null && row.registerShiftId !== null);
  } catch (cause) {
    return unavailable("unable_to_read_order_origin", cause, "Unable to read the order", orderId);
  }
}

export async function findInvoiceRequestedAt(orderId: OrderId): Promise<Result<Date | null, PersistenceError>> {
  try {
    const row = await prisma.order.findFirst({ where: { companyId: getCompanyId(), id: orderId }, select: { invoiceRequestedAt: true } });
    return ok(row?.invoiceRequestedAt ?? null);
  } catch (cause) {
    return unavailable("unable_to_read_invoice_request", cause, "Unable to read the order", orderId);
  }
}

/** The orders of a chat that a request for a factura is still in time for: the open ones and those whose document is still due. */
const takingInvoiceRequest = { cancelled: false, OR: [{ completedAt: null }, { documentRequest: { state: "due" } }] };

/**
 * Locks them in `id` order, before the message may take an order number: an issue holds its order while it waits for the row of the company.
 * `saveInvoiceRequest` reads their state again, after whoever held them.
 */
export async function lockInvoiceRequestOrders(chatId: ChatId): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const orders = await prisma.order.findMany({ where: { companyId, chatId, ...takingInvoiceRequest }, select: { id: true } });
    if (orders.length) await prisma.$queryRaw`SELECT id FROM "Order" WHERE "companyId" = ${companyId}::uuid
      AND id IN (${Prisma.join(orders.map(({ id }) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_lock_invoice_request_orders", cause, "Unable to lock the orders of the chat");
  }
}

/** Keeps the first date: a request asked twice is one request. The caller holds the contact lock of the chat. */
export async function saveInvoiceRequest(chatId: ChatId, alsoOrderId: OrderId | null, at: Date): Promise<Result<null, PersistenceError>> {
  try {
    const companyId = getCompanyId();
    const orders = await prisma.order.findMany({ where: { companyId, chatId, OR: [takingInvoiceRequest, ...(alsoOrderId ? [{ id: alsoOrderId }] : [])] }, select: { id: true } });
    if (orders.length) await prisma.order.updateMany({ where: { companyId, id: { in: orders.map(({ id }) => id) }, invoiceRequestedAt: null }, data: { invoiceRequestedAt: at } });
    else await prisma.chat.updateMany({ where: { companyId, id: chatId, invoiceRequestedAt: null }, data: { invoiceRequestedAt: at } });
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_save_invoice_request", cause, "Unable to save the request of the buyer", alsoOrderId ?? undefined);
  }
}
