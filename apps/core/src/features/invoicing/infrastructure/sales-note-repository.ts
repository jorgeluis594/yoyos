import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { isCurrency } from "@shared/money";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { isTaxDocument, type DocumentNumber, type SaleDocumentId, type SaleDocumentKind, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { OrderDocumentKinds, SaleDocumentReplay, SalesNote } from "@core/src/features/invoicing/domain/sales-note";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { salesNoteDocumentJson, salesNoteSnapshotFromJson } from "@core/src/features/invoicing/infrastructure/sale-document-rows";
import { violatedConstraint } from "@core/src/features/invoicing/infrastructure/sale-document-repository";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use sales notes" });

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "sale_document_store_failed", operation, companyId, kind: "sales_note", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
  return err(unavailable());
}

function invalidStored(companyId: string, saleDocumentId: string): Result<never, InvalidStoredData> {
  log.error({ event: "invalid_stored_sale_document", companyId, saleDocumentId, kind: "sales_note", errorCode: "INVALID_STORED_DATA" }, "invalid_stored_sale_document");
  return err({ code: "INVALID_STORED_DATA", message: "Invalid stored sale document" });
}

type NoteRecord = Readonly<{ id: string; orderId: string; series: string; number: bigint; requestedAt: Date; totalAmount: Prisma.Decimal; currency: string; document: unknown }>;

function noteOf(companyId: string, row: NoteRecord): Result<SalesNote, InvalidStoredData> {
  const snapshot = salesNoteSnapshotFromJson(row.document);
  if (!snapshot.success || !isCurrency(row.currency)) return invalidStored(companyId, row.id);
  return ok({ id: row.id as SaleDocumentId, companyId, orderId: row.orderId as OrderId, kind: "sales_note", series: row.series as Series, number: Number(row.number) as DocumentNumber,
    requestedAt: row.requestedAt, pdfSource: "own", total: { amount: Number(row.totalAmount), currency: row.currency }, snapshot: snapshot.data });
}

/**
 * Requires the issue transaction. Stores the nota de venta as a `SaleDocument` row with no tax amounts, and nothing else: no submission, no order lock.
 * A violation of the id maps to DOCUMENT_ID_CONFLICT and of the one-note-per-order index to ORDER_HAS_SALES_NOTE; the transaction rolls the number back.
 */
async function insertSalesNote(note: SalesNote): Promise<Result<null, PersistenceUnavailable | Readonly<{ code: "ORDER_HAS_SALES_NOTE" | "DOCUMENT_ID_CONFLICT"; message: string }>>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.saleDocument.create({ data: { id: note.id, companyId, orderId: note.orderId, kind: "sales_note", series: note.series, number: BigInt(note.number), pdfSource: note.pdfSource,
      requestedAt: note.requestedAt, taxableAmount: null, taxAmount: null, totalAmount: note.total.amount, currency: note.total.currency, document: salesNoteDocumentJson(note.snapshot) } });
    return ok(null);
  } catch (cause) {
    const constraint = violatedConstraint(cause);
    if (constraint === "id") return err({ code: "DOCUMENT_ID_CONFLICT", message: "The document id is already used" });
    if (constraint === "sales_note_order") return err({ code: "ORDER_HAS_SALES_NOTE", message: "The order already has a sales note" });
    if (constraint === "series_number") log.error({ event: "sale_document_number_taken", companyId, series: note.series, number: note.number }, "sale_document_number_taken");
    return failure("insert", companyId, cause);
  }
}

/** One read by id, on the primary key: where the document belongs and its snapshot only when it is a nota de venta of the order asked for. */
async function findSaleDocumentForReplay(id: SaleDocumentId, orderId: OrderId): Promise<Result<SaleDocumentReplay | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<Array<NoteRecord & { kind: string }>>(Prisma.sql`SELECT d.id, d."orderId", d."kind", d.series, d.number, d."requestedAt", d."totalAmount", d.currency,
      CASE WHEN d."kind" = 'sales_note' AND d."orderId" = ${orderId}::uuid THEN d.document END AS document
      FROM "SaleDocument" d WHERE d."companyId" = ${companyId}::uuid AND d.id = ${id}::uuid`);
    const row = rows[0];
    if (!row) return ok(null);
    const kind: SaleDocumentKind = row.kind === "sales_note" ? "sales_note" : row.kind === "business" ? "business" : "consumer";
    if (kind !== "sales_note" || row.orderId !== orderId) return ok({ orderId: row.orderId as OrderId, kind, salesNote: null });
    const note = noteOf(companyId, row);
    return note.success ? ok({ orderId: row.orderId as OrderId, kind, salesNote: note.data }) : note;
  } catch (cause) {
    return failure("find_replay", companyId, cause);
  }
}

/** The nota de venta of the order with this id; `null` for another kind, another order or another company. */
async function findSalesNote(id: SaleDocumentId, orderId: OrderId): Promise<Result<SalesNote | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<NoteRecord[]>(Prisma.sql`SELECT d.id, d."orderId", d.series, d.number, d."requestedAt", d."totalAmount", d.currency, d.document FROM "SaleDocument" d
      WHERE d."companyId" = ${companyId}::uuid AND d.id = ${id}::uuid AND d."orderId" = ${orderId}::uuid AND d."kind" = 'sales_note'`);
    const row = rows[0];
    if (!row) return ok(null);
    return noteOf(companyId, row);
  } catch (cause) {
    return failure("find_sales_note", companyId, cause);
  }
}

/** Selects only `id` and `kind` on the `(companyId, orderId, requestedAt)` index: it runs under the order lock and reads no JSON. */
async function findOrderDocumentKinds(orderId: OrderId): Promise<Result<OrderDocumentKinds, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.saleDocument.findMany({ where: { companyId, orderId }, select: { id: true, kind: true } });
    const note = rows.find((row) => row.kind === "sales_note");
    return ok({ taxDocument: rows.some((row) => isTaxDocument(row.kind as SaleDocumentKind)), salesNote: note ? note.id as SaleDocumentId : null });
  } catch (cause) {
    return failure("find_kinds", companyId, cause);
  }
}

export const salesNoteRepository = { insertSalesNote, findSaleDocumentForReplay, findSalesNote, findOrderDocumentKinds };
