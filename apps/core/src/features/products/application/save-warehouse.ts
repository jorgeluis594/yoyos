import { maxPlaceNameLength, maxWarehouses } from "@shared/contracts/branches";
import { comparableText } from "@shared/comparable-text";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

export type SaveWarehouseError = Readonly<{ code: "INVALID_INPUT" | "NAME_TAKEN" | "LIMIT_REACHED" | "WAREHOUSE_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type NamedWarehouse = Readonly<{ id: WarehouseId; name: string; nameKey: string }>;

export type SaveWarehouseDependencies = Readonly<{
  /** One transaction with the company locked, so the count and the name hold until it ends. */
  transaction: <T>(work: () => Promise<Result<T, SaveWarehouseError>>) => Promise<Result<T, SaveWarehouseError>>;
  findWarehouse: (id: WarehouseId) => Promise<Result<NamedWarehouse | null, Unavailable>>;
  findWarehouseByName: (nameKey: string) => Promise<Result<NamedWarehouse | null, Unavailable>>;
  countWarehouses: () => Promise<Result<number, Unavailable>>;
  insertWarehouse: (warehouse: NamedWarehouse) => Promise<Result<null, Unavailable>>;
  updateWarehouseName: (warehouse: NamedWarehouse) => Promise<Result<null, Unavailable>>;
}>;

export type SavedWarehouse = Readonly<{ id: WarehouseId; created: boolean }>;

const refuse = (code: SaveWarehouseError["code"], message: string) => err<SaveWarehouseError>({ code, message });

function named(id: WarehouseId, input: string): NamedWarehouse | null {
  const name = input.trim();
  return name.length >= 1 && name.length <= maxPlaceNameLength ? { id, name, nameKey: comparableText(name) } : null;
}

async function nameIsFree(warehouse: NamedWarehouse, deps: SaveWarehouseDependencies): Promise<Result<null, SaveWarehouseError>> {
  const found = await deps.findWarehouseByName(warehouse.nameKey);
  if (!found.success) return found;
  return found.data && found.data.id !== warehouse.id ? refuse("NAME_TAKEN", "There is already a warehouse with that name") : ok(null);
}

/** Creates a warehouse with no stock. Repeating an id answers the stored one without changes. */
export function createWarehouse(input: Readonly<{ id: WarehouseId; name: string }>, deps: SaveWarehouseDependencies): Promise<Result<SavedWarehouse, SaveWarehouseError>> {
  const warehouse = named(input.id, input.name);
  if (!warehouse) return Promise.resolve(refuse("INVALID_INPUT", "Invalid warehouse"));
  return deps.transaction<SavedWarehouse>(async () => {
    const stored = await deps.findWarehouse(input.id);
    if (!stored.success) return stored;
    if (stored.data) return ok({ id: stored.data.id, created: false });
    const free = await nameIsFree(warehouse, deps);
    if (!free.success) return free;
    const count = await deps.countWarehouses();
    if (!count.success) return count;
    if (count.data >= maxWarehouses) return refuse("LIMIT_REACHED", "Warehouse limit reached");
    const inserted = await deps.insertWarehouse(warehouse);
    return inserted.success ? ok({ id: warehouse.id, created: true }) : inserted;
  });
}

export function renameWarehouse(input: Readonly<{ id: WarehouseId; name: string }>, deps: SaveWarehouseDependencies): Promise<Result<SavedWarehouse, SaveWarehouseError>> {
  const warehouse = named(input.id, input.name);
  if (!warehouse) return Promise.resolve(refuse("INVALID_INPUT", "Invalid warehouse"));
  return deps.transaction<SavedWarehouse>(async () => {
    const stored = await deps.findWarehouse(input.id);
    if (!stored.success) return stored;
    if (!stored.data) return refuse("WAREHOUSE_NOT_FOUND", "Warehouse not found");
    const free = await nameIsFree(warehouse, deps);
    if (!free.success) return free;
    const updated = await deps.updateWarehouseName(warehouse);
    return updated.success ? ok({ id: warehouse.id, created: false }) : updated;
  });
}
