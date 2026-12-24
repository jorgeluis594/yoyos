import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { inLockedCompany } from "@core/src/shared/infrastructure/company-transaction";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { EventHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { createMainPlaces, type CreateMainPlacesDependencies } from "@core/src/features/branches/application/create-main-places";
import { loadWorkplaces, type PlacesReadError, type WorkplaceAccess } from "@core/src/features/branches/application/load-workplaces";
import { listPlaces } from "@core/src/features/branches/application/list-places";
import { createBranch, updateBranch, type BranchEdit, type BranchInput, type SaveBranchDependencies } from "@core/src/features/branches/application/save-branch";
import type { Branch } from "@core/src/features/branches/domain/branch";
import * as repository from "@core/src/features/branches/infrastructure/branch-repository";
import { listBranchSellerIds, readTeamPlaces, replaceAssignments, type AssignedPlaces } from "@core/src/features/branches/infrastructure/assignment-repository";
import { productsWarehouses } from "@core/src/features/products/warehouses-composition";
import { findMainBranch, findMainBranchWarehouseId, insertMainBranch, newBranchId } from "@core/src/features/branches/infrastructure/branch-repository";
import { readPlaces } from "@core/src/features/branches/infrastructure/workplaces-repository";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import { createProductsMainWarehouse } from "@core/src/features/products/main-warehouse-composition";
import { branchesFeature } from "@core/src/features/business-features/composition";

export type { WorkplaceAccess, AssignedPlaces };
export { saleBranch, saleStockScope, sellsInBranch } from "@core/src/features/branches/domain/workplaces";

const reportMainBranchMissing = (companyId: CompanyId, stage: string) =>
  log.error({ event: "main_branch_missing", companyId, stage }, "main_branch_missing");

/** The main branch and its warehouse for the code with no person: the public catalog, WhatsApp and jobs. It joins an open transaction of the company. */
function mainBranch(companyId: CompanyId, stage: string): Promise<Result<Branch, PlacesReadError>> {
  return withTenantIsolation(companyId, async () => {
    const found = await findMainBranch();
    if (!found.success) return found;
    if (found.data) return ok(found.data);
    reportMainBranchMissing(companyId, stage);
    return err({ code: "INVALID_STORED_DATA" as const, message: "The business has no main branch" });
  });
}

/** The main branch's warehouse, as where stock is written and as what a read adds up. */
export type MainStock = Readonly<{ warehouseId: WarehouseId; scope: StockScope }>;

/** Runs `work` with the main warehouse of the company of the tenant context, for the callers that name no warehouse yet. */
export async function withMainStock<R>(work: (stock: MainStock) => Promise<R>): Promise<R | Result<never, PlacesReadError>> {
  const companyId = getCompanyId() as CompanyId;
  const found = await withTenantIsolation(companyId, () => findMainBranchWarehouseId());
  if (!found.success) return found;
  const id = found.data;
  if (!id) {
    reportMainBranchMissing(companyId, "main_stock");
    return err({ code: "INVALID_STORED_DATA" as const, message: "The business has no main branch" });
  }
  return work({ warehouseId: id, scope: [id] });
}

/** The main branch's stock, for the reads that resolve it before opening their budgeted snapshot. */
export const mainStockScope = () => withMainStock(async ({ scope }) => ok(scope));

/** Both inserts or neither; a failed statement leaves the transaction rolled back. */
const transaction: CreateMainPlacesDependencies["transaction"] = async (work) => {
  try {
    return await withinTransaction(work);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to create the main places" });
  }
};

/** Creates the main warehouse and branch of the company; repeating it answers `existing`. */
function createMainPlacesOf(companyId: CompanyId) {
  let ids: { warehouseId: string; branchId: string } | null = null;
  const done = withTenantIsolation(companyId, () => createMainPlaces({
    transaction,
    createMainWarehouse: async () => {
      const created = await createProductsMainWarehouse();
      if (created.success) ids = { warehouseId: created.data, branchId: "" };
      return created;
    },
    insertMainBranch: (branch) => {
      if (ids) ids.branchId = branch.id;
      return insertMainBranch(branch);
    },
    hasMainBranch: async () => {
      const found = await findMainBranch();
      return found.success ? ok(found.data !== null) : found;
    },
    newBranchId,
  }));
  return done.then((result) => ({ result, ids: result.success && result.data === "created" ? ids : null }));
}

type Manager = Readonly<{ companyId: CompanyId; userId: UserId }>;

const saving = (companyId: CompanyId): SaveBranchDependencies => ({
  transaction: (work) => inLockedCompany(companyId, "branch_save_failed", work),
  findBranch: repository.findBranch, findBranchByName: repository.findBranchByName, countBranches: repository.countBranches,
  hasWarehouse: repository.hasWarehouse, insertBranch: repository.insertBranch, updateBranch: repository.updateBranch,
});

async function saveBranch<Input>(access: Manager, work: (input: Input, deps: SaveBranchDependencies) => ReturnType<typeof createBranch>, input: Input) {
  const result = await work(input, saving(access.companyId));
  if (result.success) log.info({ event: "branch_saved", companyId: access.companyId, userId: access.userId, branchId: result.data.id,
    created: result.data.created, warehouseChanged: result.data.warehouseChanged }, "branch_saved");
  return result;
}

/** Handler of `company_created`: the company gets its main warehouse and branch; a repeated or retried job creates nothing. */
export const createMainPlacesHandler: EventHandler<AppEvents, "company_created"> = async (payload, _metadata, context) => {
  const started = performance.now();
  const { result, ids } = await createMainPlacesOf(payload.companyId);
  if (!result.success) {
    log.error({ event: "main_warehouse_create_failed", companyId: payload.companyId, errorCode: result.error.code, attempt: context.attempt, retryable: true, err: result.error }, "main_warehouse_create_failed");
    return err({ code: result.error.code, message: result.error.message, retryable: true });
  }
  log.info({ event: "main_warehouse_created", companyId: payload.companyId, warehouseId: ids?.warehouseId ?? null, branchId: ids?.branchId ?? null,
    created: result.data === "created", attempt: context.attempt, durationMs: Math.round(performance.now() - started) }, "main_warehouse_created");
  return ok(undefined);
};

export const branches = {
  /** Where the person of the request works; feature off, the main branch and its warehouse. */
  loadWorkplaces: (access: WorkplaceAccess) => withTenantIsolation(access.companyId, () =>
    loadWorkplaces(access, { readPlaces, reportMainBranchMissing: (companyId) => reportMainBranchMissing(companyId, "load_workplaces"),
      includesBranches: (features) => features.includes(branchesFeature) })),
  mainBranch,
  /** The ids of the sellers assigned to a branch; who has every branch is not listed. Joins the active transaction. */
  listBranchSellerIds,
  /** Name, address and phone of the branch of an order, for its ticket; `null` when the order has none. */
  findTicketBranch: (companyId: CompanyId, orderId: string) => withTenantIsolation(companyId, () => repository.findTicketBranch(orderId)),
  /** «Sucursales»: both lists and their changes; the route has asked for `branches.manage`. */
  listPlaces: (companyId: CompanyId) => withTenantIsolation(companyId, () =>
    listPlaces({ listBranches: repository.listBranches, listWarehouses: () => productsWarehouses.list(companyId) })),
  createBranch: (input: BranchInput, access: Manager) => saveBranch(access, createBranch, input),
  updateBranch: (input: BranchEdit, access: Manager) => saveBranch(access, updateBranch, input),
  createWarehouse: productsWarehouses.create,
  renameWarehouse: productsWarehouses.rename,
  /** For «Equipo», which owns the changes of a person: both join its transaction. */
  readTeamPlaces,
  replaceAssignments,
  createMainPlaces: async (companyId: CompanyId) => (await createMainPlacesOf(companyId)).result,
};
