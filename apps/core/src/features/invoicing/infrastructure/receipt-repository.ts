import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { isCurrency } from "@shared/money";
import { receiptKinds, type QueuedReceipt, type ReceiptDocument, type ReceiptId, type ReceiptNumber, type Series } from "@core/src/features/invoicing/domain/receipt";
import type { ReceiptCardRow } from "@core/src/features/invoicing/application/read-order-receipt";
import type { ReceiptChange, ReceiptCode, ReceiptStoreOps, ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { buyerFromJson, documentFromJson, documentJson, outcomeColumns, receiptFromRow, rejectionReasons, taxAuthorityOf, totalsOf } from "@core/src/features/invoicing/infrastructure/receipt-rows";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use electronic receipts" });

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "electronic_receipt_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
  return err(unavailable());
}

/** The constraint a unique violation names, from the error's message and metadata (both carry it, depending on the driver). */
function violatedConstraint(cause: unknown): string | null {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError) && !(cause instanceof Error)) return null;
  let meta = "";
  try { meta = JSON.stringify((cause as { meta?: unknown }).meta ?? {}) + JSON.stringify(cause.cause ?? {}); } catch { /* the message is enough */ }
  const text = `${cause.message} ${meta}`;
  if (!/23505|P2002|unique/i.test(`${(cause as { code?: string }).code ?? ""} ${text}`)) return null;
  return /ElectronicReceipt_live_order_key|ElectronicReceipt_own_order_key/.test(text) ? "live_order" : /ElectronicReceipt_pkey/.test(text) ? "id"
    : /ElectronicReceipt_companyId_series_number_key|series.*number/.test(text) ? "series_number" : "other";
}

/** Requires the issue transaction. A violation of the id maps to RECEIPT_ID_CONFLICT, of the one-document-per-order indexes to ORDER_HAS_RECEIPT, of series and number to an error log. */
async function insertQueuedReceipt(receipt: QueuedReceipt, document: ReceiptDocument): Promise<Result<null, PersistenceUnavailable | ReceiptCode>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.electronicReceipt.create({ data: { id: receipt.id, companyId, orderId: receipt.orderId, receiptKind: receipt.receiptKind, series: receipt.series, number: BigInt(receipt.number),
      status: "queued", pdfSource: receipt.pdfSource, lastSentAt: receipt.lastSentAt, requestedAt: receipt.requestedAt, taxableAmount: receipt.totals.taxable.amount, taxAmount: receipt.totals.tax.amount, totalAmount: receipt.totals.total.amount, currency: receipt.totals.total.currency,
      document: documentJson(document), nextCheckAt: receipt.nextCheckAt } });
    return ok(null);
  } catch (cause) {
    const constraint = violatedConstraint(cause);
    if (constraint === "id") return err({ code: "RECEIPT_ID_CONFLICT", message: "The receipt id is already used" });
    if (constraint === "live_order") return err({ code: "ORDER_HAS_RECEIPT", message: "The order already has a receipt" });
    if (constraint === "series_number") {
      log.error({ event: "electronic_receipt_number_taken", companyId, series: receipt.series, number: receipt.number }, "electronic_receipt_number_taken");
      return err(unavailable());
    }
    return failure("insert", companyId, cause);
  }
}

async function findReceipt(receiptId: ReceiptId): Promise<Result<ReceiptWithDocument | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.electronicReceipt.findFirst({ where: { id: receiptId, companyId } });
    if (!row) return ok(null);
    const receipt = receiptFromRow(row);
    const document = documentFromJson(row.document);
    if (!receipt.success || !document.success) {
      log.error({ event: "invalid_stored_electronic_receipt", companyId, receiptId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_electronic_receipt");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored receipt" });
    }
    return ok({ receipt: receipt.data, document: document.data });
  } catch (cause) {
    return failure("find", companyId, cause);
  }
}

/** Conditional on the stored status; also clears the claim. False when someone else already moved the receipt. */
async function saveReceiptOutcome(change: ReceiptChange): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const updated = await prisma.electronicReceipt.updateMany({ where: { id: change.receipt.id, companyId, status: { in: [...change.expected] } }, data: outcomeColumns(change.receipt) });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("save_outcome", companyId, cause);
  }
}

/** The id of any receipt of the order, whatever its status: one indexed row served by `(companyId, orderId, requestedAt)`. */
async function findOrderReceiptId(orderId: OrderId): Promise<Result<ReceiptId | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.electronicReceipt.findFirst({ where: { companyId, orderId }, select: { id: true } });
    return ok(row ? row.id as ReceiptId : null);
  } catch (cause) {
    return failure("find_order_receipt", companyId, cause);
  }
}

type CardRecord = Readonly<{
  id: string; receiptKind: string; series: string; number: bigint; status: string; requestedAt: Date; issuedAt: Date | null; taxableAmount: Prisma.Decimal; taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal; currency: string; taxAuthorityStatus: string | null; taxAuthorityCode: string | null; taxAuthorityDescription: string | null; nextCheckAt: Date | null; rejectionReason: string | null; providerMessage: string | null; buyer: unknown;
}>;

/** One indexed row of the latest document: the columns plus `document->'buyer'`, with no document, provider record or order. It filters `"companyId"` explicitly. */
async function findLatestReceiptCard(orderId: OrderId): Promise<Result<ReceiptCardRow | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<CardRecord[]>(Prisma.sql`SELECT id, "receiptKind", series, number, status, "requestedAt", "issuedAt", "taxableAmount", "taxAmount", "totalAmount", currency,
      "taxAuthorityStatus", "taxAuthorityCode", "taxAuthorityDescription", "nextCheckAt", "rejectionReason", "providerMessage", document->'buyer' AS buyer
      FROM "ElectronicReceipt" WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid ORDER BY "requestedAt" DESC LIMIT 1`);
    const row = rows[0];
    if (!row) return ok(null);
    const buyer = buyerFromJson(row.buyer);
    const receiptKind = receiptKinds.find((candidate) => candidate === row.receiptKind);
    const currency = isCurrency(row.currency) ? row.currency : null;
    const status = ["queued", "unconfirmed", "issued", "rejected"].find((candidate) => candidate === row.status) as ReceiptCardRow["status"] | undefined;
    const reason = row.rejectionReason === null ? null : rejectionReasons.find((candidate) => candidate === row.rejectionReason) ?? "invalid";
    if (!buyer.success || !receiptKind || !currency || !status || reason === "invalid") {
      log.error({ event: "invalid_stored_electronic_receipt", companyId, receiptId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_electronic_receipt");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored receipt" });
    }
    return ok({
      id: row.id as ReceiptId, receiptKind, series: row.series as Series, number: Number(row.number) as ReceiptNumber, status, requestedAt: row.requestedAt, issuedAt: row.issuedAt,
      totals: totalsOf(row, currency), taxAuthority: taxAuthorityOf(row.taxAuthorityStatus, row.taxAuthorityCode, row.taxAuthorityDescription), nextCheckAt: row.nextCheckAt,
      rejection: reason === null ? null : { reason, providerMessage: row.providerMessage, afterIssue: row.issuedAt !== null }, buyer: buyer.data,
    });
  } catch (cause) {
    return failure("find_card", companyId, cause);
  }
}

export const receiptRepository: Pick<ReceiptStoreOps, "findReceipt" | "insertQueuedReceipt" | "findOrderReceiptId" | "saveReceiptOutcome"> & { findLatestReceiptCard: typeof findLatestReceiptCard } =
  { findReceipt, insertQueuedReceipt, findOrderReceiptId, saveReceiptOutcome, findLatestReceiptCard };
