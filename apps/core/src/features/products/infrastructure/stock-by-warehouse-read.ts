import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";

/** A variant's units in each warehouse of the scope, in the order of the scope. */
export type VariantStockByWarehouse = Readonly<{ variantId: VariantId; units: readonly Readonly<{ warehouseId: WarehouseId; quantity: number }>[] }>;
export type StockByWarehouseError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

const rowSchema = z.strictObject({ variantId: z.uuid(), warehouseId: z.uuid(), quantity: z.bigint().nonnegative().refine((value) => value <= BigInt(Number.MAX_SAFE_INTEGER)).transform(Number) });

/** Every variant of the product in every warehouse of the scope, in one statement; a warehouse without a stock row reads 0. */
export async function readStockByWarehouse(productId: ProductId, scope: StockScope): Promise<Result<readonly VariantStockByWarehouse[], StockByWarehouseError>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT v.id AS "variantId", place.id AS "warehouseId", coalesce(s.quantity, 0)::bigint AS quantity
      FROM "ProductVariant" v
      CROSS JOIN unnest(${[...scope]}::uuid[]) WITH ORDINALITY AS place(id, position)
      LEFT JOIN "WarehouseStock" s ON s."companyId" = v."companyId" AND s."variantId" = v.id AND s."warehouseId" = place.id
      WHERE v."companyId" = ${getCompanyId()}::uuid AND v."productId" = ${productId}::uuid
      ORDER BY v.id, place.position`);
    const variants = new Map<VariantId, { warehouseId: WarehouseId; quantity: number }[]>();
    for (const raw of rows) {
      const parsed = rowSchema.safeParse(raw);
      if (!parsed.success) {
        log.error({ event: "invalid_stored_variant_stock", productId }, "invalid_stored_variant_stock");
        return err({ code: "INVALID_STORED_DATA", message: "Unable to read stock" });
      }
      const variantId = parsed.data.variantId as VariantId;
      const units = variants.get(variantId) ?? [];
      units.push({ warehouseId: parsed.data.warehouseId as WarehouseId, quantity: parsed.data.quantity });
      variants.set(variantId, units);
    }
    return ok([...variants].map(([variantId, units]) => ({ variantId, units })));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_stock_by_warehouse", productId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_stock_by_warehouse");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read stock" });
  }
}

const holdingSchema = z.strictObject({ warehouseId: z.uuid(), name: z.string(), quantity: z.bigint().positive().transform(Number) });
export type VariantHolding = Readonly<{ warehouseId: WarehouseId; name: string; quantity: number }>;

/** The units these variants have in every warehouse of the company that holds any, added up per warehouse, oldest warehouse first. */
export async function readVariantHoldings(variantIds: readonly VariantId[]): Promise<Result<readonly VariantHolding[], StockByWarehouseError>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT w.id AS "warehouseId", w.name, sum(s.quantity)::bigint AS quantity
      FROM "WarehouseStock" s JOIN "Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId"
      WHERE s."companyId" = ${getCompanyId()}::uuid AND s."variantId" = ANY(${[...variantIds]}::uuid[]) AND s.quantity > 0
      GROUP BY w.id, w.name, w."createdAt" ORDER BY w."createdAt", w.id`);
    const parsed = z.array(holdingSchema).safeParse(rows);
    if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "Unable to read stock" });
    return ok(parsed.data.map((row) => ({ ...row, warehouseId: row.warehouseId as WarehouseId })));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_variant_holdings", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_variant_holdings");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read stock" });
  }
}
