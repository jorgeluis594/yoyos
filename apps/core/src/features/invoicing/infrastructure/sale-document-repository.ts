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
import type { OrderDocumentsRead, SalesNoteCardRow, SaleDocumentCardRow } from "@core/src/features/invoicing/application/read-order-sale-documents";
import type { TaxSubmissionChange, SaleDocumentCode, SaleDocumentStoreOps, TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { buyerFromJson, documentFromJson, documentJson, totalsOf } from "@core/src/features/invoicing/infrastructure/sale-document-rows";
import { joinedColumns, outcomeColumns, rejectionReasons, taxAuthorityOf, taxSubmissionFromRow, type TaxSubmissionColumns } from "@core/src/features/invoicing/infrastructure/tax-submission-rows";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use sale documents" });

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "sale_document_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
  return err(unavailable());
}

/** The constraint a unique violation names, from the error's message and metadata (both carry it, depending on the driver). */
export function violatedConstraint(cause: unknown): "tax_order" | "sales_note_order" | "id" | "series_number" | "other" | null {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError) && !(cause instanceof Error)) return null;
  let meta = "";
  try { meta = JSON.stringify((cause as { meta?: unknown }).meta ?? {}) + JSON.stringify(cause.cause ?? {}); } catch { /* the message is enough */ }
  const text = `${cause.message} ${meta}`;
  if (!/23505|P2002|unique/i.test(`${(cause as { code?: string }).code ?? ""} ${text}`)) return null;
  return /SaleDocument_tax_order_key/.test(text) ? "tax_order" : /SaleDocument_sales_note_order_key/.test(text) ? "sales_note_order" : /SaleDocument_pkey/.test(text) ? "id"
    : /SaleDocument_companyId_series_number_key|series.*number/.test(text) ? "series_number" : "other";
}

/** Requires the issue transaction. Stores the document and its queued submission, both or neither. A violation of the id maps to DOCUMENT_ID_CONFLICT, of the one-document-per-order index to ORDER_HAS_TAX_DOCUMENT, of series and number to an error log. */
async function insertQueuedTaxSubmission(submission: QueuedTaxSubmission, document: TaxSnapshot): Promise<Result<null, PersistenceUnavailable | SaleDocumentCode>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  const stored = submission.document;
  try {
    await prisma.saleDocument.create({ data: { id: stored.id, companyId, orderId: stored.orderId, kind: stored.kind, series: stored.series, number: BigInt(stored.number),
      pdfSource: stored.pdfSource, requestedAt: stored.requestedAt, taxableAmount: stored.totals.taxable.amount, taxAmount: stored.totals.tax.amount, totalAmount: stored.totals.total.amount,
      currency: stored.totals.total.currency, document: documentJson(document) } });
    await prisma.taxSubmission.create({ data: { saleDocumentId: stored.id, companyId, status: "queued", lastSentAt: submission.lastSentAt, nextCheckAt: submission.nextCheckAt } });
    return ok(null);
  } catch (cause) {
    const constraint = violatedConstraint(cause);
    if (constraint === "id") return err({ code: "DOCUMENT_ID_CONFLICT", message: "The submission id is already used" });
    if (constraint === "tax_order") return err({ code: "ORDER_HAS_TAX_DOCUMENT", message: "The order already has a submission" });
    if (constraint === "series_number") {
      log.error({ event: "tax_submission_number_taken", companyId, series: stored.series, number: stored.number }, "tax_submission_number_taken");
      return err(unavailable());
    }
    return failure("insert", companyId, cause);
  }
}

type FoundRow = TaxSubmissionColumns & Readonly<{ document: unknown }>;

/** One statement: the submission by its primary key joined to its document by the document's primary key. */
async function findTaxSubmission(saleDocumentId: SaleDocumentId): Promise<Result<TaxSubmissionWithDocument | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<FoundRow[]>(Prisma.sql`SELECT ${joinedColumns}, d.document FROM "TaxSubmission" s
      JOIN "SaleDocument" d ON d."companyId" = s."companyId" AND d.id = s."saleDocumentId"
      WHERE s."companyId" = ${companyId}::uuid AND s."saleDocumentId" = ${saleDocumentId}::uuid`);
    const row = rows[0];
    if (!row) return ok(null);
    const submission = taxSubmissionFromRow(row);
    const document = documentFromJson(row.document);
    if (!submission.success) {
      log.error({ event: "invalid_stored_tax_submission", companyId, saleDocumentId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_tax_submission");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored tax submission" });
    }
    if (!document.success) {
      log.error({ event: "invalid_stored_sale_document", companyId, saleDocumentId, kind: row.kind, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_sale_document");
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
    const updated = await prisma.taxSubmission.updateMany({ where: { saleDocumentId: change.submission.saleDocumentId, companyId, status: { in: [...change.expected] } }, data: outcomeColumns(change.submission) });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("save_outcome", companyId, cause);
  }
}

/** The id of any boleta or factura of the order, whatever its status: one indexed row served by `(companyId, orderId, requestedAt)`. */
async function findOrderTaxDocumentId(orderId: OrderId): Promise<Result<SaleDocumentId | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    // Only a boleta or factura: a nota de venta never blocks one.
    const row = await prisma.saleDocument.findFirst({ where: { companyId, orderId, kind: { in: [...taxDocumentKinds] } }, select: { id: true } });
    return ok(row ? row.id as SaleDocumentId : null);
  } catch (cause) {
    return failure("find_order_tax_document", companyId, cause);
  }
}

type CardRecord = Readonly<{
  id: string; kind: string; series: string; number: bigint; requestedAt: Date; taxableAmount: Prisma.Decimal | null; taxAmount: Prisma.Decimal | null; totalAmount: Prisma.Decimal | null; currency: string | null;
  status: string | null; issuedAt: Date | null; taxAuthorityStatus: string | null; taxAuthorityCode: string | null; taxAuthorityDescription: string | null; nextCheckAt: Date | null;
  rejectionReason: string | null; providerMessage: string | null; buyer: unknown;
}>;

function invalidCard(companyId: string, row: CardRecord): Result<never, InvalidStoredData> {
  log.error({ event: "invalid_stored_sale_document", companyId, saleDocumentId: row.id, kind: row.kind, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_sale_document");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored sale document" });
}

function taxCardRowOf(row: CardRecord): SaleDocumentCardRow | null | "invalid" {
  const buyer = buyerFromJson(row.buyer);
  const kind = taxDocumentKinds.find((candidate) => candidate === row.kind);
  const currency = row.currency !== null && isCurrency(row.currency) ? row.currency : null;
  const status = ["queued", "unconfirmed", "issued", "rejected"].find((candidate) => candidate === row.status) as SaleDocumentCardRow["status"] | undefined;
  const totals = currency ? totalsOf(row, currency) : null;
  const reason = row.rejectionReason === null ? null : rejectionReasons.find((candidate) => candidate === row.rejectionReason) ?? "invalid";
  if (!buyer.success || !kind || !currency || !totals || !status || reason === "invalid") return "invalid";
  return {
    id: row.id as SaleDocumentId, kind, series: row.series as Series, number: Number(row.number) as DocumentNumber, status, requestedAt: row.requestedAt, issuedAt: row.issuedAt,
    totals, taxAuthority: taxAuthorityOf(row.taxAuthorityStatus, row.taxAuthorityCode, row.taxAuthorityDescription), nextCheckAt: row.nextCheckAt,
    rejection: reason === null ? null : { reason, providerMessage: row.providerMessage, afterIssue: row.issuedAt !== null }, buyer: buyer.data,
  };
}

/**
 * One statement on the `(companyId, orderId, requestedAt DESC)` index: the order's latest boleta or factura with its submission and the columns plus `document->'buyer'`,
 * and its nota de venta with only `id`, `series` and `number`. It never reads a nota de venta's `document`, a provider record or an order. It filters `"companyId"` explicitly.
 */
async function findOrderDocumentsCard(orderId: OrderId): Promise<Result<OrderDocumentsRead, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<CardRecord[]>(Prisma.sql`(SELECT d.id, d."kind", d.series, d.number, d."requestedAt", d."taxableAmount", d."taxAmount", d."totalAmount", d.currency,
      s.status, s."issuedAt", s."taxAuthorityStatus", s."taxAuthorityCode", s."taxAuthorityDescription", s."nextCheckAt", s."rejectionReason", s."providerMessage", d.document->'buyer' AS buyer
      FROM "SaleDocument" d LEFT JOIN "TaxSubmission" s ON s."companyId" = d."companyId" AND s."saleDocumentId" = d.id
      WHERE d."companyId" = ${companyId}::uuid AND d."orderId" = ${orderId}::uuid AND d."kind" IN ('consumer', 'business') ORDER BY d."requestedAt" DESC LIMIT 1)
      UNION ALL
      (SELECT d.id, d."kind", d.series, d.number, d."requestedAt", NULL::numeric, NULL::numeric, NULL::numeric, NULL::text, NULL::text, NULL::timestamptz, NULL::text, NULL::text, NULL::text,
        NULL::timestamptz, NULL::text, NULL::text, NULL::jsonb
      FROM "SaleDocument" d WHERE d."companyId" = ${companyId}::uuid AND d."orderId" = ${orderId}::uuid AND d."kind" = 'sales_note' LIMIT 1)`);
    let taxDocument: SaleDocumentCardRow | null = null;
    let salesNote: SalesNoteCardRow | null = null;
    for (const row of rows) {
      if (row.kind === "sales_note") { salesNote = { id: row.id as SaleDocumentId, series: row.series as Series, number: Number(row.number) as DocumentNumber }; continue; }
      const tax = taxCardRowOf(row);
      if (tax === "invalid" || tax === null) return invalidCard(companyId, row);
      taxDocument = tax;
    }
    return ok({ taxDocument, salesNote });
  } catch (cause) {
    return failure("find_card", companyId, cause);
  }
}

export const saleDocumentRepository: Pick<SaleDocumentStoreOps, "findTaxSubmission" | "insertQueuedTaxSubmission" | "findOrderTaxDocumentId" | "saveTaxSubmissionOutcome"> & { findOrderDocumentsCard: typeof findOrderDocumentsCard } =
  { findTaxSubmission, insertQueuedTaxSubmission, findOrderTaxDocumentId, saveTaxSubmissionOutcome, findOrderDocumentsCard };

/** How many boletas and facturas the company has, and how many the tax authority has not confirmed. */
export async function countTaxSubmissions(companyId: string): Promise<Result<Readonly<{ any: boolean; unconfirmed: number }>, PersistenceUnavailable>> {
  try {
    const [total, unconfirmed] = await Promise.all([
      prisma.taxSubmission.count({ where: { companyId } }),
      prisma.taxSubmission.count({ where: { companyId, status: { in: ["queued", "unconfirmed"] } } }),
    ]);
    return ok({ any: total > 0, unconfirmed });
  } catch (cause) { return failure("count_tax_submissions", companyId, cause); }
}
