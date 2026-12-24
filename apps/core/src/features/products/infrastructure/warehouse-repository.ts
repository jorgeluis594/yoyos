import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { comparableText } from "@shared/comparable-text";
import type { MainWarehouseWriteError } from "@core/src/features/products/application/create-main-warehouse";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";

/**
 * The units of the variant aliased `v` added up over the scope, as a lateral relation aliased `s` with one `quantity`: one row per variant,
 * however many warehouses, and 0 without a stock row. Read it with `CROSS JOIN LATERAL` or `LEFT JOIN LATERAL … ON true`.
 */
export const stockIn = (scope: StockScope) => Prisma.sql`LATERAL (SELECT coalesce(sum(w.quantity), 0)::bigint AS quantity FROM "WarehouseStock" w
  WHERE w."companyId" = v."companyId" AND w."variantId" = v.id AND w."warehouseId" = ANY(${[...scope]}::uuid[])) s`;

export const newWarehouseId = () => randomUUID() as WarehouseId;

/** Plain insert: the unique index on the name refuses a second one. */
export async function insertMainWarehouse(warehouse: Readonly<{ id: WarehouseId; name: string }>): Promise<Result<null, MainWarehouseWriteError>> {
  try {
    await prisma.warehouse.create({ data: { id: warehouse.id, name: warehouse.name, nameKey: comparableText(warehouse.name) } });
    return ok(null);
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") return err({ code: "PLACE_TAKEN", message: "The warehouse already exists" });
    log.error({ event: "main_warehouse_insert_failed", companyId: getCompanyId(), err: cause }, "main_warehouse_insert_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to store the main warehouse" });
  }
}
