import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { comparableText } from "@shared/comparable-text";
import type { MainWarehouseWriteError } from "@core/src/features/products/application/create-main-warehouse";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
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
