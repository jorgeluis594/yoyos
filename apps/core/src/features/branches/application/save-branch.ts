import { maxBranchAddressLength, maxBranches, maxBranchPhoneLength } from "@shared/place-limits";
import { comparableText } from "@shared/comparable-text";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parsePlaceName, type BranchId, type PlaceName } from "@core/src/features/branches/domain/branch";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

export type SaveBranchError = Readonly<{
  code: "INVALID_INPUT" | "NAME_TAKEN" | "LIMIT_REACHED" | "WAREHOUSE_NOT_FOUND" | "BRANCH_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE";
  message: string;
}>;
type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type BranchInput = Readonly<{ id: BranchId; name: string; address: string; phone: string; warehouseId: WarehouseId }>;
/** Without a warehouse the branch keeps the one it has. */
export type BranchEdit = Omit<BranchInput, "warehouseId"> & Readonly<{ warehouseId?: WarehouseId }>;
export type BranchValues = Readonly<{ id: BranchId; name: PlaceName; nameKey: string; address: string | null; phone: string | null; warehouseId: WarehouseId }>;

export type SaveBranchDependencies = Readonly<{
  /** One transaction with the company locked, so the count and the name hold until it ends. */
  transaction: <T>(work: () => Promise<Result<T, SaveBranchError>>) => Promise<Result<T, SaveBranchError>>;
  findBranch: (id: BranchId) => Promise<Result<Readonly<{ warehouseId: WarehouseId }> | null, Unavailable>>;
  findBranchByName: (nameKey: string) => Promise<Result<Readonly<{ id: BranchId }> | null, Unavailable>>;
  countBranches: () => Promise<Result<number, Unavailable>>;
  hasWarehouse: (id: WarehouseId) => Promise<Result<boolean, Unavailable>>;
  insertBranch: (branch: BranchValues) => Promise<Result<null, Unavailable>>;
  updateBranch: (branch: BranchValues) => Promise<Result<null, Unavailable>>;
}>;

export type SavedBranch = Readonly<{ id: BranchId; created: boolean; warehouseChanged: boolean }>;

const refuse = (code: SaveBranchError["code"], message: string) => err<SaveBranchError>({ code, message });

function parseBranch(input: BranchEdit): Omit<BranchValues, "warehouseId"> | null {
  const name = parsePlaceName(input.name);
  const address = input.address.trim();
  const phone = input.phone.trim();
  if (!name || address.length > maxBranchAddressLength || phone.length > maxBranchPhoneLength) return null;
  return { id: input.id, name, nameKey: comparableText(name), address: address || null, phone: phone || null };
}

/** The name is free and the warehouse is one of the company's. */
async function checkBranch(branch: BranchValues, deps: SaveBranchDependencies): Promise<Result<null, SaveBranchError>> {
  const sameName = await deps.findBranchByName(branch.nameKey);
  if (!sameName.success) return sameName;
  if (sameName.data && sameName.data.id !== branch.id) return refuse("NAME_TAKEN", "There is already a branch with that name");
  const warehouse = await deps.hasWarehouse(branch.warehouseId);
  if (!warehouse.success) return warehouse;
  return warehouse.data ? ok(null) : refuse("WAREHOUSE_NOT_FOUND", "Warehouse not found");
}

/** Creates a branch. Repeating an id answers the stored one without changes. */
export function createBranch(input: BranchInput, deps: SaveBranchDependencies): Promise<Result<SavedBranch, SaveBranchError>> {
  const parsed = parseBranch(input);
  if (!parsed) return Promise.resolve(refuse("INVALID_INPUT", "Invalid branch"));
  const branch = { ...parsed, warehouseId: input.warehouseId };
  return deps.transaction<SavedBranch>(async () => {
    const stored = await deps.findBranch(branch.id);
    if (!stored.success) return stored;
    if (stored.data) return ok({ id: branch.id, created: false, warehouseChanged: false });
    const checked = await checkBranch(branch, deps);
    if (!checked.success) return checked;
    const count = await deps.countBranches();
    if (!count.success) return count;
    if (count.data >= maxBranches) return refuse("LIMIT_REACHED", "Branch limit reached");
    const inserted = await deps.insertBranch(branch);
    return inserted.success ? ok({ id: branch.id, created: true, warehouseChanged: false }) : inserted;
  });
}

export function updateBranch(input: BranchEdit, deps: SaveBranchDependencies): Promise<Result<SavedBranch, SaveBranchError>> {
  const parsed = parseBranch(input);
  if (!parsed) return Promise.resolve(refuse("INVALID_INPUT", "Invalid branch"));
  return deps.transaction<SavedBranch>(async () => {
    const stored = await deps.findBranch(input.id);
    if (!stored.success) return stored;
    if (!stored.data) return refuse("BRANCH_NOT_FOUND", "Branch not found");
    const branch = { ...parsed, warehouseId: input.warehouseId ?? stored.data.warehouseId };
    const checked = await checkBranch(branch, deps);
    if (!checked.success) return checked;
    const updated = await deps.updateBranch(branch);
    return updated.success ? ok({ id: branch.id, created: false, warehouseChanged: stored.data.warehouseId !== branch.warehouseId }) : updated;
  });
}
