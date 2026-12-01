import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { DocumentType, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to number the receipt" });

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "electronic_receipt_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
  return err(unavailable());
}

/** Requires the issue transaction. One `UPDATE … RETURNING` takes the series row lock, so two issues of the same series get consecutive numbers. */
export async function takeNextNumber(documentType: DocumentType): Promise<Result<Readonly<{ series: Series; number: ReceiptNumber }>, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<Array<{ series: string; number: bigint }>>(Prisma.sql`UPDATE "ReceiptSeries" SET "nextNumber" = "nextNumber" + 1
      WHERE "companyId" = ${companyId}::uuid AND "documentType" = ${documentType} RETURNING series, "nextNumber" - 1 AS number`);
    const row = rows[0];
    if (!row) return failure("take_number", companyId, new Prisma.PrismaClientUnknownRequestError("The company has no series", { clientVersion: "-" }));
    return ok({ series: row.series as Series, number: Number(row.number) as ReceiptNumber });
  } catch (cause) {
    return failure("take_number", companyId, cause);
  }
}

/** Inside Tx2: the number goes back only while it is still the last one taken. Otherwise the gap stays. */
export async function returnNumber(documentType: DocumentType, series: Series, number: ReceiptNumber): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    const given = await prisma.$executeRaw(Prisma.sql`UPDATE "ReceiptSeries" SET "nextNumber" = ${number}
      WHERE "companyId" = ${companyId}::uuid AND "documentType" = ${documentType} AND series = ${series} AND "nextNumber" = ${number + 1}`);
    if (given === 0) log.info({ event: "electronic_receipt_number_not_returned", companyId, documentType, series, number }, "electronic_receipt_number_not_returned");
    return ok(given === 1);
  } catch (cause) {
    return failure("return_number", companyId, cause);
  }
}
