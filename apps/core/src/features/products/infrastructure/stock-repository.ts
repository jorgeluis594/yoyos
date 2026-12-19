import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import type { StockCount } from "@core/src/features/products/domain/stock-level";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { findMainWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";

/**
 * Replaces the stock counts with one UPDATE, in the order given (variant order), next to the RLS tenant predicate.
 * Call it inside the editing transaction. Timeouts and lock conflicts are rethrown for the caller's transaction boundary to log;
 * any other failure is logged here once as `product_stock_write_failed` and answered as `PERSISTENCE_UNAVAILABLE`.
 */
export async function writeStock(companyId: CompanyId, counts: readonly StockCount[]): Promise<Result<void, ProductReadError>> {
  const started = performance.now();
  const failed = (errorCode: "UNEXPECTED_ROW_COUNT" | "PERSISTENCE_UNAVAILABLE", cause?: unknown) => {
    log.error({ event: "product_stock_write_failed", companyId, stage: "write", errorCode, durationMs: Math.round(performance.now() - started), ...cause === undefined ? {} : { err: cause } }, "product_stock_write_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
  };
  try {
    const warehouseId = await findMainWarehouseId("write_stock");
    if (!warehouseId) return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    const rows = Prisma.join(counts.map((item) => Prisma.sql`(${item.variantId}::uuid, ${BigInt(item.stock)}::bigint)`));
    const written = await prisma.$executeRaw(Prisma.sql`UPDATE "WarehouseStock" s SET quantity = v.quantity
      FROM (VALUES ${rows}) AS v(id, quantity)
      WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = v.id AND s."companyId" = ${companyId}::uuid`);
    return written === counts.length ? ok(undefined) : failed("UNEXPECTED_ROW_COUNT");
  } catch (error) {
    if (transactionFailureStage(error)) throw error;
    return failed("PERSISTENCE_UNAVAILABLE", error);
  }
}
