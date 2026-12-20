import type { Result } from "@shared/result";
import type { CompanyCreated } from "@core/src/features/companies/application/events";
import { mainWarehouseName, type WarehouseId } from "@core/src/features/products/domain/warehouse";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type CreateMainWarehouseDependencies = Readonly<{
  /** INSERT … ON CONFLICT ("companyId") WHERE "isMain" DO NOTHING; "existing" when the company already has its main warehouse. */
  insertMainWarehouse: (warehouse: Readonly<{ id: WarehouseId; name: string }>) => Promise<Result<"created" | "existing", PersistenceError>>;
  newWarehouseId: () => WarehouseId;
}>;

/** Gives the company of the event its main warehouse; running it again changes nothing. Call it inside the company's tenant context. */
export function createMainWarehouse(
  _payload: CompanyCreated,
  deps: CreateMainWarehouseDependencies,
): Promise<Result<"created" | "existing", PersistenceError>> {
  return deps.insertMainWarehouse({ id: deps.newWarehouseId(), name: mainWarehouseName });
}
