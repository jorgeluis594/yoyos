import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { isCurrency } from "@shared/money";
import { type QueuedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { taxDocumentKinds, type TaxSnapshot, type SaleDocumentId, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { SaleDocumentCardRow } from "@core/src/features/invoicing/application/read-order-sale-documents";
import type { TaxSubmissionChange, SaleDocumentCode, SaleDocumentStoreOps, TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { buyerFromJson, documentFromJson, documentJson, outcomeColumns, taxSubmissionFromRow, rejectionReasons, taxAuthorityOf, totalsOf } from "@core/src/features/invoicing/infrastructure/sale-document-rows";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use sale documents" });

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "sale_document_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
  return err(unavailable());
}

/** The constraint a unique violation names, from the error's message and metadata (both carry it, depending on the driver). */
function violatedConstraint(cause: unknown): string | null {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError) && !(cause instanceof Error)) return null;
  let meta = "";
  try { meta = JSON.stringify((cause as { meta?: unknown }).meta ?? {}) + JSON.stringify(cause.cause ?? {}); } catch { /* the message is enough */ }
  const text = `${cause.message} ${meta}`;
  if (!/23505|P2002|unique/i.test(`${(cause as { code?: string }).code ?? ""} ${text}`)) return null;
  return /SaleDocument_live_order_key|SaleDocument_own_order_key/.test(text) ? "live_order" : /SaleDocument_pkey/.test(text) ? "id"
    : /SaleDocument_companyId_series_number_key|series.*number/.test(text) ? "series_number" : "other";
}

/** Requires the issue transaction. A violation of the id maps to DOCUMENT_ID_CONFLICT, of the one-document-per-order indexes to ORDER_HAS_TAX_DOCUMENT, of series and number to an error log. */
async function insertQueuedTaxSubmission(submission: QueuedTaxSubmission, document: TaxSnapshot): Promise<Result<null, PersistenceUnavailable | SaleDocumentCode>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.saleDocument.create({ data: { id: submission.id, companyId, orderId: submission.orderId, kind: submission.kind, series: submission.series, number: BigInt(submission.number),
      status: "queued", pdfSource: submission.pdfSource, lastSentAt: submission.lastSentAt, requestedAt: submission.requestedAt, taxableAmount: submission.totals.taxable.amount, taxAmount: submission.totals.tax.amount, totalAmount: submission.totals.total.amount, currency: submission.totals.total.currency,
      document: documentJson(document), nextCheckAt: submission.nextCheckAt } });
    return ok(null);
  } catch (cause) {
    const constraint = violatedConstraint(cause);
    if (constraint === "id") return err({ code: "DOCUMENT_ID_CONFLICT", message: "The submission id is already used" });
    if (constraint === "live_order") return err({ code: "ORDER_HAS_TAX_DOCUMENT", message: "The order already has a submission" });
    if (constraint === "series_number") {
      log.error({ event: "tax_submission_number_taken", companyId, series: submission.series, number: submission.number }, "tax_submission_number_taken");
      return err(unavailable());
    }
    return failure("insert", companyId, cause);
  }
}

async function findTaxSubmission(saleDocumentId: SaleDocumentId): Promise<Result<TaxSubmissionWithDocument | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.saleDocument.findFirst({ where: { id: saleDocumentId, companyId } });
    if (!row) return ok(null);
    const submission = taxSubmissionFromRow(row);
    const document = documentFromJson(row.document);
    if (!submission.success || !document.success) {
      log.error({ event: "invalid_stored_tax_submission", companyId, saleDocumentId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_tax_submission");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored sale document" });
    }
    return ok({ submission: submission.data, document: document.data });
  } catch (cause) {
    return failure("find", companyId, cause);
  }
}

/** Conditional on the stored status; also clears the claim. False when someone else already moved the submission. */
async function saveTaxSubmissionOutcome(change: TaxSubmissionChange): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const updated = await prisma.saleDocument.updateMany({ where: { id: change.submission.id, companyId, status: { in: [...change.expected] } }, data: outcomeColumns(change.submission) });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("save_outcome", companyId, cause);
  }
}

/** The id of any submission of the order, whatever its status: one indexed row served by `(companyId, orderId, requestedAt)`. */
async function findOrderTaxDocumentId(orderId: OrderId): Promise<Result<SaleDocumentId | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.saleDocument.findFirst({ where: { companyId, orderId }, select: { id: true } });
    return ok(row ? row.id as SaleDocumentId : null);
  } catch (cause) {
    return failure("find_order_tax_document", companyId, cause);
  }
}

type CardRecord = Readonly<{
  id: string; kind: string; series: string; number: bigint; status: string; requestedAt: Date; issuedAt: Date | null; taxableAmount: Prisma.Decimal; taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal; currency: string; taxAuthorityStatus: string | null; taxAuthorityCode: string | null; taxAuthorityDescription: string | null; nextCheckAt: Date | null; rejectionReason: string | null; providerMessage: string | null; buyer: unknown;
}>;

/** One indexed row of the latest document: the columns plus `document->'buyer'`, with no document, provider record or order. It filters `"companyId"` explicitly. */
async function findLatestSaleDocumentCard(orderId: OrderId): Promise<Result<SaleDocumentCardRow | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<CardRecord[]>(Prisma.sql`SELECT id, "kind", series, number, status, "requestedAt", "issuedAt", "taxableAmount", "taxAmount", "totalAmount", currency,
      "taxAuthorityStatus", "taxAuthorityCode", "taxAuthorityDescription", "nextCheckAt", "rejectionReason", "providerMessage", document->'buyer' AS buyer
      FROM "SaleDocument" WHERE "companyId" = ${companyId}::uuid AND "orderId" = ${orderId}::uuid ORDER BY "requestedAt" DESC LIMIT 1`);
    const row = rows[0];
    if (!row) return ok(null);
    const buyer = buyerFromJson(row.buyer);
    const kind = taxDocumentKinds.find((candidate) => candidate === row.kind);
    const currency = isCurrency(row.currency) ? row.currency : null;
    const status = ["queued", "unconfirmed", "issued", "rejected"].find((candidate) => candidate === row.status) as SaleDocumentCardRow["status"] | undefined;
    const reason = row.rejectionReason === null ? null : rejectionReasons.find((candidate) => candidate === row.rejectionReason) ?? "invalid";
    if (!buyer.success || !kind || !currency || !status || reason === "invalid") {
      log.error({ event: "invalid_stored_tax_submission", companyId, saleDocumentId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_tax_submission");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored sale document" });
    }
    return ok({
      id: row.id as SaleDocumentId, kind, series: row.series as Series, number: Number(row.number) as DocumentNumber, status, requestedAt: row.requestedAt, issuedAt: row.issuedAt,
      totals: totalsOf(row, currency), taxAuthority: taxAuthorityOf(row.taxAuthorityStatus, row.taxAuthorityCode, row.taxAuthorityDescription), nextCheckAt: row.nextCheckAt,
      rejection: reason === null ? null : { reason, providerMessage: row.providerMessage, afterIssue: row.issuedAt !== null }, buyer: buyer.data,
    });
  } catch (cause) {
    return failure("find_card", companyId, cause);
  }
}

export const saleDocumentRepository: Pick<SaleDocumentStoreOps, "findTaxSubmission" | "insertQueuedTaxSubmission" | "findOrderTaxDocumentId" | "saveTaxSubmissionOutcome"> & { findLatestSaleDocumentCard: typeof findLatestSaleDocumentCard } =
  { findTaxSubmission, insertQueuedTaxSubmission, findOrderTaxDocumentId, saveTaxSubmissionOutcome, findLatestSaleDocumentCard };
