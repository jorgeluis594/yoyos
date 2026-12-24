import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Branch, WarehouseRef } from "@core/src/features/branches/domain/branch";

type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type WarehouseWithUse = WarehouseRef & Readonly<{ hasMovements: boolean; hasStock: boolean }>;
export type ManagedPlaces = Readonly<{
  branches: readonly Branch[];
  warehouses: readonly (WarehouseWithUse & Readonly<{ branches: readonly string[] }>)[];
}>;

export type ListPlacesDependencies = Readonly<{
  listBranches: () => Promise<Result<readonly Branch[], Unavailable>>;
  listWarehouses: () => Promise<Result<readonly WarehouseWithUse[], Unavailable>>;
}>;

/** Both lists of «Sucursales». */
export async function listPlaces(deps: ListPlacesDependencies): Promise<Result<ManagedPlaces, Unavailable>> {
  const branches = await deps.listBranches();
  if (!branches.success) return branches;
  const warehouses = await deps.listWarehouses();
  if (!warehouses.success) return warehouses;
  return ok({
    branches: branches.data,
    warehouses: warehouses.data.map((warehouse) => ({ ...warehouse,
      branches: branches.data.filter((branch) => branch.warehouse.id === warehouse.id).map((branch) => branch.name) })),
  });
}
