import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Permission } from "@core/src/features/users/domain/role-permissions";
import type { Branch, BranchId, WarehouseRef } from "@core/src/features/branches/domain/branch";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";

/** Every branch and warehouse of the business and the ones assigned to one person. */
export type Places = Readonly<{
  branches: readonly Branch[];
  warehouses: readonly WarehouseRef[];
  assignedBranchIds: readonly BranchId[];
  assignedWarehouseIds: readonly WarehouseId[];
}>;

/** Where one person works. With the feature off there is only the main branch and its warehouse. */
export type Workplaces = Readonly<{
  enabled: boolean;
  /** The person has every branch: `branches.manage`. */
  everyBranch: boolean;
  main: Branch;
  /** Those the person can see; empty without `orders.view`. */
  branches: readonly Branch[];
  /** `branches.manage`: all; `orders.sell`: the assigned ones; otherwise none. */
  sellsIn: readonly Branch[];
  /** `orders.view`: all; otherwise the assigned ones. */
  warehouses: readonly WarehouseRef[];
}>;

export type WorkplaceRules = Readonly<{ enabled: boolean; permissions: readonly Permission[] }>;

export function buildWorkplaces(places: Places, main: Branch, { enabled, permissions }: WorkplaceRules): Workplaces {
  const everyBranch = permissions.includes("branches.manage");
  const viewsOrders = permissions.includes("orders.view");
  const branches = enabled ? places.branches : [main];
  const warehouses = enabled ? places.warehouses : places.warehouses.filter((warehouse) => warehouse.id === main.warehouse.id);
  const assignedBranches = new Set(places.assignedBranchIds);
  const assignedWarehouses = new Set(places.assignedWarehouseIds);
  // With the feature off places are not asked: whoever sells does it in the main branch.
  const sellerBranches = enabled ? branches.filter((branch) => assignedBranches.has(branch.id)) : branches;
  return {
    enabled, everyBranch, main,
    branches: viewsOrders ? branches : [],
    sellsIn: everyBranch ? branches : permissions.includes("orders.sell") ? sellerBranches : [],
    warehouses: viewsOrders ? warehouses : warehouses.filter((warehouse) => assignedWarehouses.has(warehouse.id)),
  };
}

export type BranchRefusal = Readonly<{ code: "BRANCH_NOT_ALLOWED" | "BRANCH_REQUIRED"; message: string }>;
export type WarehouseRefusal = Readonly<{ code: "WAREHOUSE_NOT_ALLOWED" | "WAREHOUSE_REQUIRED"; message: string }>;

const branchNotAllowed = { code: "BRANCH_NOT_ALLOWED", message: "The branch is not one of yours" } as const;
const warehouseNotAllowed = { code: "WAREHOUSE_NOT_ALLOWED", message: "The warehouse is not one of yours" } as const;

/**
 * The branch a sale belongs to. Feature off: the main one, whatever was named, if the person sells. On: the named one if the person sells there;
 * none named: their only one. A branch that does not exist, is of another company or is not theirs gets the same refusal.
 */
export function saleBranch(named: BranchId | null, workplaces: Workplaces): Result<Branch, BranchRefusal> {
  const { enabled, sellsIn, main } = workplaces;
  if (!enabled) return sellsIn.length ? ok(main) : err(branchNotAllowed);
  if (named !== null) {
    const branch = sellsIn.find((candidate) => candidate.id === named);
    return branch ? ok(branch) : err(branchNotAllowed);
  }
  const [only, ...others] = sellsIn;
  return only && !others.length ? ok(only) : err({ code: "BRANCH_REQUIRED", message: "Choose the branch" });
}

/** The warehouse the person adjusts, with the same rule as `saleBranch` over their warehouses. */
export function adjustableWarehouse(named: WarehouseId | null, workplaces: Workplaces): Result<WarehouseRef, WarehouseRefusal> {
  const { enabled, warehouses, main } = workplaces;
  if (!enabled) {
    const usable = warehouses.find((warehouse) => warehouse.id === main.warehouse.id);
    return usable ? ok(usable) : err(warehouseNotAllowed);
  }
  if (named !== null) {
    const warehouse = warehouses.find((candidate) => candidate.id === named);
    return warehouse ? ok(warehouse) : err(warehouseNotAllowed);
  }
  const [only, ...others] = warehouses;
  return only && !others.length ? ok(only) : err({ code: "WAREHOUSE_REQUIRED", message: "Choose the warehouse" });
}

/** Whether the client knows branches (`current`) or is an installed app, told apart by the missing header. */
export type BranchesClient = "current" | "installed";

/** The warehouses whose units a read of products, variants and movements adds up. */
export function productStockScope(named: WarehouseId | null, workplaces: Workplaces, client: BranchesClient): Result<StockScope, WarehouseRefusal> {
  const { enabled, warehouses, sellsIn, everyBranch, main } = workplaces;
  if (!enabled) return ok(warehouses.some((warehouse) => warehouse.id === main.warehouse.id) ? [main.warehouse.id] : []);
  if (named !== null) return warehouses.some((warehouse) => warehouse.id === named) ? ok([named]) : err(warehouseNotAllowed);
  const [only, ...others] = sellsIn;
  // An installed app cannot say which warehouse a figure is of: a seller with one branch reads that branch's.
  if (client === "installed" && !everyBranch && only && !others.length) return ok([only.warehouse.id]);
  return ok(warehouses.map((warehouse) => warehouse.id));
}

/** Who may be named as the seller of a sale of a branch: who has every branch, or who sells and is assigned to it. */
export const sellsInBranch = (person: Readonly<{ id: string; permissions: readonly Permission[] }>, assigned: ReadonlySet<string>): boolean =>
  person.permissions.includes("branches.manage") || (person.permissions.includes("orders.sell") && assigned.has(person.id));

/** The warehouses a read of a sale adds up: the one of the branch of the sale, or all of the person's while none is chosen. */
export function saleStockScope(named: BranchId | null, workplaces: Workplaces): Result<StockScope, Readonly<{ code: "BRANCH_NOT_ALLOWED"; message: string }>> {
  const branch = saleBranch(named, workplaces);
  if (branch.success) return ok([branch.data.warehouse.id]);
  if (branch.error.code === "BRANCH_REQUIRED" && workplaces.sellsIn.length) return ok(workplaces.warehouses.map((warehouse) => warehouse.id));
  return err(branchNotAllowed);
}
