import type { CompanyId, UserId } from "@shared/identity";
import { inLockedCompany } from "@core/src/shared/infrastructure/company-transaction";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createWarehouse, renameWarehouse, type SaveWarehouseDependencies } from "@core/src/features/products/application/save-warehouse";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import * as warehouses from "@core/src/features/products/infrastructure/warehouse-repository";

type Access = Readonly<{ companyId: CompanyId; userId: UserId }>;

const dependencies = (companyId: CompanyId): SaveWarehouseDependencies => ({
  transaction: (work) => inLockedCompany(companyId, "warehouse_save_failed", work),
  findWarehouse: warehouses.findWarehouse, findWarehouseByName: warehouses.findWarehouseByName, countWarehouses: warehouses.countWarehouses,
  insertWarehouse: warehouses.insertWarehouse, updateWarehouseName: warehouses.updateWarehouseName,
});

async function saved(access: Access, work: typeof createWarehouse, input: Readonly<{ id: WarehouseId; name: string }>) {
  const result = await work(input, dependencies(access.companyId));
  if (result.success) log.info({ event: "warehouse_saved", companyId: access.companyId, userId: access.userId, warehouseId: result.data.id, created: result.data.created }, "warehouse_saved");
  return result;
}

/**
 * The management of warehouses, offered to `branches`. Apart from the products composition, which publishes events: branches
 * is loaded by the event handlers.
 */
export const productsWarehouses = {
  create: (input: Readonly<{ id: WarehouseId; name: string }>, access: Access) => saved(access, createWarehouse, input),
  rename: (input: Readonly<{ id: WarehouseId; name: string }>, access: Access) => saved(access, renameWarehouse, input),
  list: (companyId: CompanyId) => withTenantIsolation(companyId, async () => await warehouses.listWarehouses()),
};
