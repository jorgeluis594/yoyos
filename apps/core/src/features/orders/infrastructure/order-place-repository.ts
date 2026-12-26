import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { TransactionEndingError } from "@core/src/shared/application/contained-failure";
import { Prisma } from "@prisma/client";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { transactionEndingOrThrow } from "@core/src/shared/infrastructure/persistence-error";

/** Where an order sells and takes its stock from. A cancelled order takes from nowhere. */
export type OrderPlace = Readonly<{
  orderId: OrderId;
  branch: Readonly<{ id: BranchId; name: string }>;
  warehouse: Readonly<{ id: WarehouseId; name: string }> | null;
  /** Where its lines' units belong, also when cancelled: the stored warehouse, else the one of the order's branch today. For reads only. */
  stockWarehouseId: WarehouseId;
}>;

/** The places of some orders of the company in one statement: the stored warehouse once deducted, else the one of the order's branch today. */
export async function findOrderPlaces(ids: readonly OrderId[]): Promise<Result<readonly OrderPlace[], TransactionEndingError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<{ orderId: string; branchId: string; branchName: string; warehouseId: string | null; warehouseName: string | null; stockWarehouseId: string }[]>(Prisma.sql`
      SELECT o.id AS "orderId", b.id AS "branchId", b.name AS "branchName", w.id AS "warehouseId", w.name AS "warehouseName",
        COALESCE(o."stockWarehouseId", v."warehouseId") AS "stockWarehouseId"
      FROM "Order" o
      JOIN "Branch" b ON b."companyId" = o."companyId" AND b.id = o."branchId"
      JOIN "BranchStockWarehouse" v ON v."companyId" = o."companyId" AND v."branchId" = o."branchId"
      LEFT JOIN "Warehouse" w ON w."companyId" = o."companyId" AND NOT o.cancelled
        AND w.id = CASE WHEN o."stockDeducted" THEN o."stockWarehouseId" ELSE v."warehouseId" END
      WHERE o."companyId" = ${companyId}::uuid AND o.id = ANY(${[...ids]}::uuid[])`);
    return ok<readonly OrderPlace[]>(rows.map((row) => ({ orderId: row.orderId as OrderId, branch: { id: row.branchId as BranchId, name: row.branchName },
      stockWarehouseId: row.stockWarehouseId as WarehouseId,
      warehouse: row.warehouseId === null || row.warehouseName === null ? null : { id: row.warehouseId as WarehouseId, name: row.warehouseName } })));
  } catch (cause) { return err(transactionEndingOrThrow(cause, "Unable to read the places of the orders")); }
}
