import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import type { Branch, BranchId, PlaceName } from "@core/src/features/branches/domain/branch";
import type { Places } from "@core/src/features/branches/domain/workplaces";
import type { PlacesReadError } from "@core/src/features/branches/application/load-workplaces";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const branchRow = z.object({ id: z.uuid(), name: z.string(), address: z.string().nullable(), phone: z.string().nullable(), isMain: z.boolean(),
  warehouseId: z.uuid(), warehouseName: z.string() });
const placesRow = z.object({
  branches: z.array(branchRow),
  warehouses: z.array(z.object({ id: z.uuid(), name: z.string() })),
  assignedBranchIds: z.array(z.uuid()),
  assignedWarehouseIds: z.array(z.uuid()),
});

const toBranch = (row: z.infer<typeof branchRow>): Branch => ({ id: row.id as BranchId, name: row.name as PlaceName, address: row.address,
  phone: row.phone, isMain: row.isMain, warehouse: { id: row.warehouseId as WarehouseId, name: row.warehouseName } });

/** The places of the business, main branch first, and the person's assignments, in one statement. */
export async function readPlaces(companyId: CompanyId, userId: UserId): Promise<Result<Places, PlacesReadError>> {
  let rows: unknown[];
  try {
    rows = await prisma.$queryRaw<unknown[]>`SELECT
      (SELECT coalesce(json_agg(json_build_object('id', b.id, 'name', b.name, 'address', b.address, 'phone', b.phone, 'isMain', b."isMain",
          'warehouseId', w.id, 'warehouseName', w.name) ORDER BY b."isMain" DESC, b."createdAt", b.id), '[]')
        FROM "Branch" b JOIN "Warehouse" w ON w."companyId" = b."companyId" AND w.id = b."warehouseId" WHERE b."companyId" = ${companyId}::uuid) AS branches,
      (SELECT coalesce(json_agg(json_build_object('id', w.id, 'name', w.name) ORDER BY w."createdAt", w.id), '[]')
        FROM "Warehouse" w WHERE w."companyId" = ${companyId}::uuid) AS warehouses,
      (SELECT coalesce(json_agg(a."branchId"), '[]') FROM "BranchAssignment" a
        WHERE a."companyId" = ${companyId}::uuid AND a."userId" = ${userId}) AS "assignedBranchIds",
      (SELECT coalesce(json_agg(a."warehouseId"), '[]') FROM "WarehouseAssignment" a
        WHERE a."companyId" = ${companyId}::uuid AND a."userId" = ${userId}) AS "assignedWarehouseIds"`;
  } catch (cause) {
    log.error({ event: "places_read_failed", companyId, err: cause }, "places_read_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the branches" });
  }
  const parsed = placesRow.safeParse(rows[0]);
  if (!parsed.success) {
    log.error({ event: "places_stored_data_invalid", companyId, errorCode: "INVALID_STORED_DATA" }, "places_stored_data_invalid");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored places" });
  }
  return ok({
    branches: parsed.data.branches.map(toBranch),
    warehouses: parsed.data.warehouses.map(({ id, name }) => ({ id: id as WarehouseId, name })),
    assignedBranchIds: parsed.data.assignedBranchIds as BranchId[],
    assignedWarehouseIds: parsed.data.assignedWarehouseIds as WarehouseId[],
  });
}
