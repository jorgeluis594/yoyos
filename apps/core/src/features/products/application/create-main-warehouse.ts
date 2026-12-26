import { map } from "@shared/functional";
import type { Result } from "@shared/result";
import { mainWarehouseName, type WarehouseId } from "@core/src/features/products/domain/warehouse";

export type MainWarehouseWriteError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "PLACE_TAKEN"; message: string }>;

export type CreateMainWarehouseDependencies = Readonly<{
  /** Plain insert: `PLACE_TAKEN` when the company already has a main warehouse or one with that name. */
  insertMainWarehouse: (warehouse: Readonly<{ id: WarehouseId; name: string }>) => Promise<Result<null, MainWarehouseWriteError>>;
  newWarehouseId: () => WarehouseId;
}>;

/** Inserts the main warehouse of the company of the tenant context and answers its id. */
export async function createMainWarehouse(deps: CreateMainWarehouseDependencies): Promise<Result<WarehouseId, MainWarehouseWriteError>> {
  const id = deps.newWarehouseId();
  return map(await deps.insertMainWarehouse({ id, name: mainWarehouseName }), () => id);
}
