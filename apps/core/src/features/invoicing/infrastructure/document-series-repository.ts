import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { TaxDocumentKind, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to number the sale document" });

function failure(operation: string, companyId: string, kind: TaxDocumentKind, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "sale_document_store_failed", companyId, kind, operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
  return err(unavailable());
}

/** Requires the issue transaction. One `UPDATE … RETURNING` takes the series row lock, so two issues of the same series get consecutive numbers. */
export async function takeNextNumber(kind: TaxDocumentKind): Promise<Result<Readonly<{ series: Series; number: DocumentNumber }>, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<Array<{ series: string; number: bigint }>>(Prisma.sql`UPDATE "DocumentSeries" SET "nextNumber" = "nextNumber" + 1
      WHERE "companyId" = ${companyId}::uuid AND "kind" = ${kind} RETURNING series, "nextNumber" - 1 AS number`);
    const row = rows[0];
    if (!row) return failure("take_number", companyId, kind, new Prisma.PrismaClientUnknownRequestError("The company has no series", { clientVersion: "-" }));
    return ok({ series: row.series as Series, number: Number(row.number) as DocumentNumber });
  } catch (cause) {
    return failure("take_number", companyId, kind, cause);
  }
}
