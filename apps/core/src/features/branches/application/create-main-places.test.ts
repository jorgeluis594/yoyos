import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { createMainPlaces, type CreateMainPlacesDependencies } from "@core/src/features/branches/application/create-main-places";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const taken = err({ code: "PLACE_TAKEN" as const, message: "Taken" });
function dependencies(over: Partial<CreateMainPlacesDependencies> = {}) {
  const insertMainBranch = vi.fn<CreateMainPlacesDependencies["insertMainBranch"]>(async () => ok(null));
  const deps: CreateMainPlacesDependencies = {
    transaction: async (work) => work(), createMainWarehouse: async () => ok("warehouse" as WarehouseId), insertMainBranch,
    hasMainBranch: async () => ok(true), newBranchId: () => "branch" as BranchId, ...over,
  };
  return { deps, insertMainBranch };
}

test("creates the main warehouse and the main branch that uses it", async () => {
  const { deps, insertMainBranch } = dependencies();
  expect(await createMainPlaces(deps)).toEqual(ok("created"));
  expect(insertMainBranch).toHaveBeenCalledWith({ id: "branch", name: "Principal", warehouseId: "warehouse" });
});

test("a repeated company event finds the main places and succeeds", async () => {
  const { deps, insertMainBranch } = dependencies({ createMainWarehouse: async () => taken });
  expect(await createMainPlaces(deps)).toEqual(ok("existing"));
  expect(insertMainBranch).not.toHaveBeenCalled();
});

test("a taken name without a main branch fails instead of reporting success", async () => {
  const { deps } = dependencies({ insertMainBranch: async () => taken, hasMainBranch: async () => ok(false) });
  expect(await createMainPlaces(deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
