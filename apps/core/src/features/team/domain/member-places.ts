import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Role } from "@core/src/features/users";

/** The branches of a seller and the warehouses of an almacenero; an administrator keeps none. */
export type MemberPlaces = Readonly<{ branchIds: readonly string[]; warehouseIds: readonly string[] }>;
export type TeamCatalog = Readonly<{
  branches: readonly Readonly<{ id: string; name: string; isMain: boolean }>[];
  warehouses: readonly Readonly<{ id: string; name: string }>[];
}>;
export type PlacesError = Readonly<{ code: "PLACES_REQUIRED" | "PLACE_NOT_FOUND" | "INVALID_INPUT"; message: string }>;

export const noPlaces: MemberPlaces = { branchIds: [], warehouseIds: [] };

export type PlacesRequest = Readonly<{
  role: Role;
  /** What the administrator chose; not asked with the feature off. */
  requested: MemberPlaces;
  /** The person as stored; null for an invitation. */
  current: Readonly<{ role: Role; places: MemberPlaces }> | null;
  enabled: boolean;
  catalog: TeamCatalog;
}>;

const mainBranchOf = (catalog: TeamCatalog) => catalog.branches.filter((branch) => branch.isMain).map((branch) => branch.id);

function chosen(ids: readonly string[], existing: readonly Readonly<{ id: string }>[]): Result<readonly string[], PlacesError> {
  const unique = [...new Set(ids)];
  if (!unique.length) return err({ code: "PLACES_REQUIRED", message: "Choose at least one" });
  const known = new Set(existing.map((place) => place.id));
  return unique.every((id) => known.has(id)) ? ok(unique) : err({ code: "PLACE_NOT_FOUND", message: "Place not found" });
}

/**
 * The places a person is left with. Feature on: a seller needs a branch and an almacenero a warehouse, of this business. Off:
 * places are not asked, a seller keeps theirs or gets the main branch, and only who is already almacenero stays one.
 */
export function placesFor({ role, requested, current, enabled, catalog }: PlacesRequest): Result<MemberPlaces, PlacesError> {
  if (role === "admin") return ok(noPlaces);
  if (role === "seller") {
    if (!enabled) return ok({ branchIds: current?.places.branchIds.length ? current.places.branchIds : mainBranchOf(catalog), warehouseIds: [] });
    const branchIds = chosen(requested.branchIds, catalog.branches);
    return branchIds.success ? ok({ branchIds: branchIds.data, warehouseIds: [] }) : branchIds;
  }
  if (!enabled) return current?.role === "warehouse_keeper" ? ok({ branchIds: [], warehouseIds: current.places.warehouseIds })
    : err({ code: "INVALID_INPUT", message: "The role is not offered" });
  const warehouseIds = chosen(requested.warehouseIds, catalog.warehouses);
  return warehouseIds.success ? ok({ branchIds: [], warehouseIds: warehouseIds.data }) : warehouseIds;
}

/** What the invitation gives on joining: a seller without a branch belongs to the main one. */
export function placesOnJoin(role: Role, invited: MemberPlaces, catalog: TeamCatalog): MemberPlaces {
  if (role === "admin") return noPlaces;
  if (role === "warehouse_keeper") return { branchIds: [], warehouseIds: invited.warehouseIds };
  return { branchIds: invited.branchIds.length ? invited.branchIds : mainBranchOf(catalog), warehouseIds: [] };
}

const sameIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((id) => right.includes(id));
export const samePlaces = (left: MemberPlaces, right: MemberPlaces) => sameIds(left.branchIds, right.branchIds) && sameIds(left.warehouseIds, right.warehouseIds);
