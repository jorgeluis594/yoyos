import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { StockAdjustment } from "@core/src/features/products/domain/stock-adjustment";
import type { RecordStockAdjustmentError } from "@core/src/features/products/application/record-stock-adjustment";

/** Only a database failure becomes a result (the transaction rolls back on it); anything else is a bug and is thrown. */
function unavailable(cause: unknown, stage: "insert_adjustment"): Result<never, RecordStockAdjustmentError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "stock_adjustment_failed", companyId: getCompanyId(), stage, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "stock_adjustment_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the adjustment", stage });
}

/** One statement; the primary key decides. A concurrent insert of the same id waits for the first transaction and then inserts nothing. */
export async function insertAdjustment(adjustment: StockAdjustment): Promise<Result<boolean, RecordStockAdjustmentError>> {
  requireActiveTransaction(getCompanyId());
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`INSERT INTO "StockAdjustment" (id, "userId", note, "createdAt")
      VALUES (${adjustment.id}::uuid, ${adjustment.userId}, ${adjustment.note}, ${adjustment.createdAt}) ON CONFLICT (id) DO NOTHING RETURNING id`);
    return ok(rows.length === 1);
  } catch (cause) { return unavailable(cause, "insert_adjustment"); }
}
