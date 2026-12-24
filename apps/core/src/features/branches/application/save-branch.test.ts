import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { createBranch, updateBranch, type SaveBranchDependencies } from "@core/src/features/branches/application/save-branch";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const input = { id: "branch" as BranchId, name: " Miraflores ", address: "  ", phone: " 999 ", warehouseId: "warehouse" as WarehouseId };

function dependencies(over: Partial<SaveBranchDependencies> = {}) {
  const insertBranch = vi.fn<SaveBranchDependencies["insertBranch"]>(async () => ok(null));
  const deps: SaveBranchDependencies = {
    transaction: async (work) => work(), findBranch: async () => ok(null), findBranchByName: async () => ok(null), countBranches: async () => ok(1),
    hasWarehouse: async () => ok(true), insertBranch, updateBranch: async () => ok(null), ...over,
  };
  return { deps, insertBranch };
}

test("a branch is stored trimmed, with empty details as none", async () => {
  const { deps, insertBranch } = dependencies();
  expect(await createBranch(input, deps)).toMatchObject({ success: true, data: { created: true } });
  expect(insertBranch).toHaveBeenCalledWith({ id: "branch", name: "Miraflores", nameKey: "miraflores", address: null, phone: "999", warehouseId: "warehouse" });
});

test("a repeated id answers the stored branch, and a warehouse of somebody else or branch 21 store nothing", async () => {
  const repeated = dependencies({ findBranch: async () => ok({ warehouseId: input.warehouseId }) });
  expect(await createBranch(input, repeated.deps)).toMatchObject({ success: true, data: { created: false } });
  const full = dependencies({ countBranches: async () => ok(20) });
  expect(await createBranch(input, full.deps)).toMatchObject({ success: false, error: { code: "LIMIT_REACHED" } });
  const foreign = dependencies({ hasWarehouse: async () => ok(false) });
  expect(await createBranch(input, foreign.deps)).toMatchObject({ success: false, error: { code: "WAREHOUSE_NOT_FOUND" } });
  for (const { insertBranch } of [repeated, full, foreign]) expect(insertBranch).not.toHaveBeenCalled();
});

test("an edit that names no warehouse keeps the one the branch has now", async () => {
  const update = vi.fn<SaveBranchDependencies["updateBranch"]>(async () => ok(null));
  const { deps } = dependencies({ findBranch: async () => ok({ warehouseId: "moved" as WarehouseId }), updateBranch: update });
  const edit = { id: input.id, name: input.name, address: input.address, phone: input.phone };
  expect(await updateBranch(edit, deps)).toMatchObject({ success: true, data: { warehouseChanged: false } });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: "moved" }));
});
