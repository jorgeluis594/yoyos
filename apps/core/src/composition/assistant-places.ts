import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { branches } from "@core/src/features/branches/composition";
import { branchesFeature, isFeatureOn } from "@core/src/features/business-features/composition";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { StorePlaces } from "@core/src/features/assistants/domain/places";

type ReadError = Readonly<{ code: string; message: string }>;
export type ReadStorePlaces = (companyId: CompanyId) => Promise<Result<StorePlaces, ReadError>>;

/** The branches and warehouses the assistant's tools name. Only an administrator connects an assistant, so none is left out. */
export const readStorePlaces: ReadStorePlaces = async (companyId) => {
  const enabled = await isFeatureOn(companyId, branchesFeature);
  if (!enabled.success) return enabled;
  if (!enabled.data) {
    const main = await branches.mainBranch(companyId, "assistant");
    return main.success ? ok({ enabled: false, mainWarehouse: main.data.warehouse }) : main;
  }
  const places = await branches.listPlaces(companyId);
  if (!places.success) return places;
  const main = places.data.branches.find((branch) => branch.isMain);
  if (!main) return err({ code: "INVALID_STORED_DATA", message: "The business has no main branch" });
  return ok({
    enabled: true, mainWarehouse: main.warehouse,
    branches: places.data.branches.map(({ id, name, isMain, warehouse }) => ({ id, name, isMain, warehouse })),
    warehouses: places.data.warehouses.map(({ id, name }) => ({ id, name })),
  });
};

/** The warehouses whose units a read of products adds up: all of them, or only the main one when the store does not use warehouses. */
export const storeStockScope = (places: StorePlaces): StockScope =>
  (places.enabled ? places.warehouses : [places.mainWarehouse]).map((warehouse) => warehouse.id as WarehouseId);
