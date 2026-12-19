import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { SaleDocumentKind, DocumentNumber, DocumentSeries, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to number the sale document" });

function failure(operation: string, companyId: string, kind: SaleDocumentKind, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "sale_document_store_failed", companyId, kind, operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
  return err(unavailable());
}

/** Creates the series row of a kind that has none, with its first number. A no-op when it exists: another request may have created it first. */
async function createIfMissing(companyId: string, kind: SaleDocumentKind, series: Series): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`INSERT INTO "DocumentSeries" ("companyId", "kind", "series", "nextNumber", "providerCreated")
    VALUES (${companyId}::uuid, ${kind}, ${series}, 1, NULL) ON CONFLICT DO NOTHING`);
}

/**
 * Requires the issue transaction. One `UPDATE … RETURNING` takes the series row lock, so two issues of the same kind get consecutive numbers.
 * The tax kinds exist from the fiscal profile save; the sales note row is created here with `createWith` (the country's default series), only when `createWith` is given.
 */
export async function takeNextNumber(kind: SaleDocumentKind, options: Readonly<{ createWith?: Series }> = {}): Promise<Result<Readonly<{ series: Series; number: DocumentNumber }>, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    if (options.createWith) await createIfMissing(companyId, kind, options.createWith);
    const rows = await prisma.$queryRaw<Array<{ series: string; number: bigint }>>(Prisma.sql`UPDATE "DocumentSeries" SET "nextNumber" = "nextNumber" + 1
      WHERE "companyId" = ${companyId}::uuid AND "kind" = ${kind} RETURNING series, "nextNumber" - 1 AS number`);
    const row = rows[0];
    if (!row) return failure("take_number", companyId, kind, new Prisma.PrismaClientUnknownRequestError("The company has no series", { clientVersion: "-" }));
    return ok({ series: row.series as Series, number: Number(row.number) as DocumentNumber });
  } catch (cause) {
    return failure("take_number", companyId, kind, cause);
  }
}

/** Requires an active transaction. Creates the row when `createWith` is given and it is missing, then locks it `FOR UPDATE` and returns it; a missing row is a persistence failure. */
export async function lockDocumentSeries(kind: SaleDocumentKind, options: Readonly<{ createWith?: Series }> = {}): Promise<Result<DocumentSeries, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    if (options.createWith) await createIfMissing(companyId, kind, options.createWith);
    const rows = await prisma.$queryRaw<Array<{ series: string; nextNumber: bigint }>>(Prisma.sql`SELECT series, "nextNumber" FROM "DocumentSeries"
      WHERE "companyId" = ${companyId}::uuid AND "kind" = ${kind} FOR UPDATE`);
    const row = rows[0];
    if (!row) return failure("lock", companyId, kind, new Prisma.PrismaClientUnknownRequestError("The company has no series", { clientVersion: "-" }));
    return ok({ kind, series: row.series as Series, nextNumber: Number(row.nextNumber) as DocumentNumber });
  } catch (cause) {
    return failure("lock", companyId, kind, cause);
  }
}

/** The stored series of a kind without locking it; null when the company has none. */
export async function findDocumentSeries(kind: SaleDocumentKind): Promise<Result<DocumentSeries | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.documentSeries.findUnique({ where: { companyId_kind: { companyId, kind } }, select: { series: true, nextNumber: true } });
    return ok(row ? { kind, series: row.series as Series, nextNumber: Number(row.nextNumber) as DocumentNumber } : null);
  } catch (cause) {
    return failure("find", companyId, kind, cause);
  }
}

/** The highest number of any document of that kind issued with the series: one row read backwards on the unique (companyId, series, number); the kind is a residual filter. */
export async function findLastNumber(kind: SaleDocumentKind, series: Series): Promise<Result<DocumentNumber | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.saleDocument.findFirst({ where: { companyId, kind, series }, orderBy: { number: "desc" }, select: { number: true } });
    return ok(row ? Number(row.number) as DocumentNumber : null);
  } catch (cause) {
    return failure("last_number", companyId, kind, cause);
  }
}

/** Requires an active transaction with the row locked. Changes the series and the next number of a kind; a sales note never touches `providerCreated`. */
export async function updateDocumentSeries(change: Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.documentSeries.update({ where: { companyId_kind: { companyId, kind: change.kind } }, data: { series: change.series, nextNumber: BigInt(change.nextNumber) } });
    return ok(null);
  } catch (cause) {
    return failure("update", companyId, change.kind, cause);
  }
}
