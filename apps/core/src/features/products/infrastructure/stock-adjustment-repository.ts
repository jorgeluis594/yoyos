import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { AdjustedStock, StockAdjustment } from "@core/src/features/products/domain/stock-adjustment";
import type { RecordStockAdjustmentError } from "@core/src/features/products/application/record-stock-adjustment";
import { findMainWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";

/** Only a database failure becomes a result (the transaction rolls back on it); anything else is a bug and is thrown. */
function unavailable(cause: unknown, stage: "insert_adjustment" | "lock_stock"): Result<never, RecordStockAdjustmentError> {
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

const lockedRowSchema = z.strictObject({ variantId: z.uuid(), productId: z.uuid(), quantity: z.bigint(), productTotal: z.bigint() });
const safe = (value: bigint) => value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Locks the main-warehouse rows of these variants in variantId order (wait mode) and, in the same statement, reads the total stock of each one's product.
 * A variant without a row (missing, or another company's) is absent from the map.
 */
export async function lockAdjustedStock(variantIds: readonly VariantId[]): Promise<Result<ReadonlyMap<VariantId, AdjustedStock>, RecordStockAdjustmentError>> {
  requireActiveTransaction(getCompanyId());
  try {
    const warehouseId = await findMainWarehouseId("lock_stock");
    if (!warehouseId) return err({ code: "INVALID_STORED_DATA", message: "The company has no main warehouse", stage: "lock_stock" });
    const raw = await prisma.$queryRaw<unknown[]>(Prisma.sql`WITH locked AS (
        SELECT s."variantId" AS v, s.quantity, pv."productId" AS p FROM "WarehouseStock" s
        JOIN "ProductVariant" pv ON pv."companyId" = s."companyId" AND pv.id = s."variantId"
        WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = ANY(${[...variantIds]}::uuid[]) ORDER BY s."variantId" FOR UPDATE OF s)
      SELECT locked.v AS "variantId", locked.p AS "productId", locked.quantity, (
        SELECT COALESCE(sum(t.quantity), 0)::bigint FROM "WarehouseStock" t JOIN "ProductVariant" tv ON tv."companyId" = t."companyId" AND tv.id = t."variantId"
        WHERE t."warehouseId" = ${warehouseId}::uuid AND tv."productId" = locked.p) AS "productTotal" FROM locked`);
    const rows = z.array(lockedRowSchema).parse(raw);
    if (rows.some((row) => !safe(row.quantity) || !safe(row.productTotal))) {
      log.error({ event: "stock_adjustment_failed", companyId: getCompanyId(), stage: "lock_stock", errorCode: "INVALID_STORED_DATA" }, "stock_adjustment_failed");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored stock", stage: "lock_stock" });
    }
    return ok(new Map(rows.map((row) => [row.variantId as VariantId,
      { productId: row.productId, stock: Number(row.quantity) as NonNegativeInteger, productTotal: Number(row.productTotal) as NonNegativeInteger }])));
  } catch (cause) { return unavailable(cause, "lock_stock"); }
}
