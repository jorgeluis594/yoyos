import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { mainBranchName, type BranchId, type PlaceName } from "@core/src/features/branches/domain/branch";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
/** A unique index refused the row: the main place, or its name, is already there. */
type PlaceTaken = Readonly<{ code: "PLACE_TAKEN"; message: string }>;
type WriteError = PersistenceError | PlaceTaken;

export type CreateMainPlacesDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, WriteError>>) => Promise<Result<T, WriteError>>;
  createMainWarehouse: () => Promise<Result<WarehouseId, WriteError>>;
  insertMainBranch: (branch: Readonly<{ id: BranchId; name: PlaceName; warehouseId: WarehouseId }>) => Promise<Result<null, WriteError>>;
  hasMainBranch: () => Promise<Result<boolean, PersistenceError>>;
  newBranchId: () => BranchId;
}>;

/** Gives the company of the context its main warehouse and main branch, both or neither; running it again changes nothing. */
export async function createMainPlaces(deps: CreateMainPlacesDependencies): Promise<Result<"created" | "existing", PersistenceError>> {
  const written = await deps.transaction<null>(async () => {
    const warehouse = await deps.createMainWarehouse();
    if (!warehouse.success) return warehouse;
    return deps.insertMainBranch({ id: deps.newBranchId(), name: mainBranchName, warehouseId: warehouse.data });
  });
  if (written.success) return ok("created");
  if (written.error.code !== "PLACE_TAKEN") return err(written.error);
  // A repeated event: either unique violation rolled everything back, so the main branch says whether it was already done.
  const existing = await deps.hasMainBranch();
  if (!existing.success) return existing;
  return existing.data ? ok("existing") : err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to create the main places" });
}
