import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { comparableText } from "@shared/comparable-text";
import type { MainWarehouseWriteError } from "@core/src/features/products/application/create-main-warehouse";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { NamedWarehouse } from "@core/src/features/products/application/save-warehouse";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

/** The stock rows of the main warehouse as one joinable relation (alias `s`); the caller adds the variant and company condition. */
export const mainWarehouseStock = Prisma.sql`("WarehouseStock" s JOIN "Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId" AND w."isMain")`;

export const newWarehouseId = () => randomUUID() as WarehouseId;

/** Plain insert: the partial unique index on the main mark and the one on the name refuse a second one. */
export async function insertMainWarehouse(warehouse: Readonly<{ id: WarehouseId; name: string }>): Promise<Result<null, MainWarehouseWriteError>> {
  try {
    await prisma.warehouse.create({ data: { id: warehouse.id, name: warehouse.name, nameKey: comparableText(warehouse.name), isMain: true } });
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
