import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { comparableText } from "@shared/comparable-text";
import type { MainWarehouseWriteError } from "@core/src/features/products/application/create-main-warehouse";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { NamedWarehouse } from "@core/src/features/products/application/save-warehouse";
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

type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

async function inWarehouses<T>(event: string, work: () => Promise<T>): Promise<Result<T, Unavailable>> {
  try { return ok(await work()); }
  catch (cause) {
    log.error({ event, companyId: getCompanyId(), err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the warehouses" });
  }
}

const named = { id: true, name: true, nameKey: true } as const;
const toNamed = (row: { id: string; name: string; nameKey: string } | null): NamedWarehouse | null => row && { ...row, id: row.id as WarehouseId };

export const findWarehouse = (id: WarehouseId) => inWarehouses("warehouse_read_failed", async () =>
  toNamed(await prisma.warehouse.findFirst({ where: { id, companyId: getCompanyId() }, select: named })));

export const findWarehouseByName = (nameKey: string) => inWarehouses("warehouse_read_failed", async () =>
  toNamed(await prisma.warehouse.findFirst({ where: { nameKey, companyId: getCompanyId() }, select: named })));

export const countWarehouses = () => inWarehouses("warehouse_count_failed", () => prisma.warehouse.count({ where: { companyId: getCompanyId() } }));

export const insertWarehouse = (warehouse: NamedWarehouse) => inWarehouses("warehouse_insert_failed", async () => {
  await prisma.warehouse.create({ data: { id: warehouse.id, name: warehouse.name, nameKey: warehouse.nameKey } });
  return null;
});

export const updateWarehouseName = ({ id, name, nameKey }: NamedWarehouse) => inWarehouses("warehouse_update_failed", async () => {
  await prisma.warehouse.update({ where: { id, companyId: getCompanyId() }, data: { name, nameKey } });
  return null;
});

export type WarehouseUse = Readonly<{ id: WarehouseId; name: string; hasMovements: boolean; hasStock: boolean }>;

/** Every warehouse of the company, oldest first, and whether it was ever used and holds units. */
export const listWarehouses = () => inWarehouses("warehouse_list_failed", async (): Promise<readonly WarehouseUse[]> => {
  const rows = await prisma.$queryRaw<{ id: string; name: string; hasMovements: boolean; hasStock: boolean }[]>`SELECT w.id, w.name,
      EXISTS (SELECT 1 FROM "StockMovement" m WHERE m."companyId" = w."companyId" AND m."warehouseId" = w.id) AS "hasMovements",
      EXISTS (SELECT 1 FROM "WarehouseStock" s WHERE s."companyId" = w."companyId" AND s."warehouseId" = w.id AND s.quantity > 0) AS "hasStock"
    FROM "Warehouse" w WHERE w."companyId" = ${getCompanyId()}::uuid ORDER BY w."createdAt", w.id`;
  return rows.map((row) => ({ ...row, id: row.id as WarehouseId }));
});
