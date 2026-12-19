import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The stock rows of the main warehouse as one joinable relation (alias `s`); the caller adds the variant and company condition. */
export const mainWarehouseStock = Prisma.sql`("WarehouseStock" s JOIN "Warehouse" w ON w."companyId" = s."companyId" AND w.id = s."warehouseId" AND w."isMain")`;

export const newWarehouseId = () => randomUUID() as WarehouseId;

/** One statement, no read before it: the partial unique index decides between creating and an existing main warehouse. */
export async function insertMainWarehouse(warehouse: Readonly<{ id: WarehouseId; name: string }>): Promise<Result<"created" | "existing", PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`INSERT INTO "Warehouse" (id, name, "isMain")
      VALUES (${warehouse.id}::uuid, ${warehouse.name}, true)
      ON CONFLICT ("companyId") WHERE "isMain" DO NOTHING RETURNING id`);
    return ok(rows.length === 1 ? "created" : "existing");
  } catch (cause) {
    log.error({ event: "main_warehouse_insert_failed", companyId: getCompanyId(), err: cause }, "main_warehouse_insert_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to store the main warehouse" });
  }
}
