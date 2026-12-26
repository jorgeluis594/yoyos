import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Permission } from "@core/src/features/users/domain/role-permissions";
import { buildWorkplaces, type Places, type Workplaces } from "@core/src/features/branches/domain/workplaces";

export type PlacesReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
/** What a request has already loaded about its person. */
export type WorkplaceAccess = Readonly<{ companyId: CompanyId; userId: UserId; permissions: readonly Permission[]; features: readonly string[] }>;
export type LoadWorkplacesDependencies = Readonly<{
  /** Branches with their warehouse, warehouses and the ids assigned to the person, in one statement. */
  readPlaces: (companyId: CompanyId, userId: UserId) => Promise<Result<Places, PlacesReadError>>;
  reportMainBranchMissing: (companyId: CompanyId) => void;
  /** Whether these switched-on features include branches and warehouses. */
  includesBranches: (features: readonly string[]) => boolean;
}>;

export async function loadWorkplaces(access: WorkplaceAccess, deps: LoadWorkplacesDependencies): Promise<Result<Workplaces, PlacesReadError>> {
  const places = await deps.readPlaces(access.companyId, access.userId);
  if (!places.success) return places;
  const main = places.data.branches.find((branch) => branch.isMain);
  if (!main) {
    deps.reportMainBranchMissing(access.companyId);
    return err({ code: "INVALID_STORED_DATA", message: "The business has no main branch" });
  }
  return ok(buildWorkplaces(places.data, main, { enabled: deps.includesBranches(access.features), permissions: access.permissions }));
}
