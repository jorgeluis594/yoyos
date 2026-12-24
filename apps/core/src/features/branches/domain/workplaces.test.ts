import { expect, test } from "vitest";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import type { Branch, BranchId, PlaceName } from "@core/src/features/branches/domain/branch";
import { adjustableWarehouse, buildWorkplaces, productStockScope, saleBranch, saleStockScope, type Places } from "@core/src/features/branches/domain/workplaces";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const warehouse = (name: string) => ({ id: `warehouse-${name}` as WarehouseId, name });
const branch = (name: string, isMain = false): Branch => ({ id: `branch-${name}` as BranchId, name: name as PlaceName, address: null, phone: null, isMain, warehouse: warehouse(name) });
const main = branch("Principal", true);
const miraflores = branch("Miraflores");
const surco = branch("Surco");
const elsewhere = "branch-of-another-company" as BranchId;
const places = (branchIds: readonly Branch[] = [], warehouseNames: readonly string[] = []): Places => ({
  branches: [main, miraflores, surco], warehouses: [main.warehouse, miraflores.warehouse, surco.warehouse],
  assignedBranchIds: branchIds.map((assigned) => assigned.id), assignedWarehouseIds: warehouseNames.map((name) => warehouse(name).id),
});
const on = (role: Parameters<typeof permissionsOf>[0], assigned = places()) => buildWorkplaces(assigned, main, { enabled: true, permissions: permissionsOf(role) });
const off = (role: Parameters<typeof permissionsOf>[0], assigned = places()) => buildWorkplaces(assigned, main, { enabled: false, permissions: permissionsOf(role) });

test("a seller sells only in the assigned branches and an administrator in all", () => {
  expect(on("seller", places([miraflores])).sellsIn).toEqual([miraflores]);
  expect(on("admin").sellsIn).toEqual([main, miraflores, surco]);
  expect(on("warehouse_keeper", places([miraflores])).sellsIn).toEqual([]);
});

test("with the feature off everyone who sells does it in the main branch, whatever branch is named", () => {
  for (const workplaces of [off("admin"), off("seller"), off("seller", places([miraflores]))]) {
    expect(workplaces.sellsIn).toEqual([main]);
    expect(saleBranch(surco.id, workplaces)).toEqual({ success: true, data: main });
    expect(saleBranch(null, workplaces)).toEqual({ success: true, data: main });
  }
  expect(saleBranch(null, off("warehouse_keeper"))).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
});

test("an unnamed branch is the only one, and is required when there are none or several", () => {
  expect(saleBranch(null, on("seller", places([surco])))).toEqual({ success: true, data: surco });
  expect(saleBranch(null, on("seller"))).toMatchObject({ success: false, error: { code: "BRANCH_REQUIRED" } });
  expect(saleBranch(null, on("admin"))).toMatchObject({ success: false, error: { code: "BRANCH_REQUIRED" } });
});

test("an unknown branch and one of somebody else get the same refusal", () => {
  const seller = on("seller", places([miraflores]));
  const refused = saleBranch(elsewhere, seller);
  expect(refused).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
  expect(saleBranch(surco.id, seller)).toEqual(refused);
  expect(saleStockScope(surco.id, seller)).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
});

test("a sale reads the warehouse of its branch, or all of the person's while none is chosen", () => {
  expect(saleStockScope(miraflores.id, on("seller", places([miraflores, surco])))).toEqual({ success: true, data: [miraflores.warehouse.id] });
  expect(saleStockScope(null, on("admin"))).toEqual({ success: true, data: [main.warehouse.id, miraflores.warehouse.id, surco.warehouse.id] });
  expect(saleStockScope(null, on("seller"))).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
});

test("an almacenero sees and adjusts only the assigned warehouses", () => {
  const keeper = on("warehouse_keeper", places([], ["Surco"]));
  expect(keeper.warehouses).toEqual([surco.warehouse]);
  expect(keeper.branches).toEqual([]);
  expect(adjustableWarehouse(null, keeper)).toEqual({ success: true, data: surco.warehouse });
  expect(adjustableWarehouse(miraflores.warehouse.id, keeper)).toMatchObject({ success: false, error: { code: "WAREHOUSE_NOT_ALLOWED" } });
  expect(adjustableWarehouse(null, on("warehouse_keeper", places([], ["Surco", "Miraflores"])))).toMatchObject({ success: false, error: { code: "WAREHOUSE_REQUIRED" } });
});

test("with the feature off an almacenero keeps the main warehouse only when it is assigned", () => {
  const assigned = off("warehouse_keeper", places([], ["Principal", "Surco"]));
  expect(assigned.warehouses).toEqual([main.warehouse]);
  expect(adjustableWarehouse(surco.warehouse.id, assigned)).toEqual({ success: true, data: main.warehouse });
  const unassigned = off("warehouse_keeper", places([], ["Surco"]));
  expect(unassigned.warehouses).toEqual([]);
  expect(adjustableWarehouse(null, unassigned)).toMatchObject({ success: false, error: { code: "WAREHOUSE_NOT_ALLOWED" } });
  expect(productStockScope(null, unassigned, "current")).toEqual({ success: true, data: [] });
});

test("an installed app reads the branch's stock with one branch and the total with several", () => {
  const total = [main.warehouse.id, miraflores.warehouse.id, surco.warehouse.id];
  expect(productStockScope(null, on("seller", places([miraflores])), "installed")).toEqual({ success: true, data: [miraflores.warehouse.id] });
  expect(productStockScope(null, on("seller", places([miraflores, surco])), "installed")).toEqual({ success: true, data: total });
  expect(productStockScope(null, on("admin"), "installed")).toEqual({ success: true, data: total });
  expect(productStockScope(null, on("seller", places([miraflores])), "current")).toEqual({ success: true, data: total });
});

test("naming a warehouse that is not the person's is refused when reading products, variants and movements", () => {
  const keeper = on("warehouse_keeper", places([], ["Surco"]));
  expect(productStockScope(surco.warehouse.id, keeper, "current")).toEqual({ success: true, data: [surco.warehouse.id] });
  expect(productStockScope(miraflores.warehouse.id, keeper, "current")).toMatchObject({ success: false, error: { code: "WAREHOUSE_NOT_ALLOWED" } });
});

test("with the feature off a named warehouse reads the main one", () => {
  expect(productStockScope(surco.warehouse.id, off("admin"), "current")).toEqual({ success: true, data: [main.warehouse.id] });
});
