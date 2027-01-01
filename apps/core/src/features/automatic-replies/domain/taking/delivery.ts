import { areaIncludes, type District, type DistrictCode, type Locations } from "@shared/locations";
import { foldedPlaceName, matchesPlaceName } from "@shared/place-name";
import type { DeliveryCoverage } from "@shared/delivery-coverage";
import type { TakenData, TakenMethod } from "@core/src/features/automatic-replies/domain/taking/taken-data";

export type DistrictResolution =
  | Readonly<{ kind: "covered"; code: DistrictCode }>
  | Readonly<{ kind: "several" | "not_covered" | "unknown" }>;

/** The ways of receiving the store offers to some place. */
export function offeredMethods(store: boolean, coverage: DeliveryCoverage): readonly TakenMethod[] {
  return [...(coverage.home ? ["home" as const] : []), ...(coverage.agency ? ["agency" as const] : []), ...(store ? ["store" as const] : [])];
}

const districtsOf = (locations: Locations): readonly District[] =>
  locations.departments.flatMap((department) => locations.getProvinces(department.code).flatMap((province) => locations.getDistricts(province.code)));

/** The district the buyer's words name among the ones covered by `method`, or by any method with delivery. */
export function resolveDistrict(place: NonNullable<TakenData["place"]>, method: TakenMethod | null, coverage: DeliveryCoverage,
  locations: Locations): DistrictResolution {
  const districts = districtsOf(locations);
  const exact = districts.filter((district) => foldedPlaceName(district.name) === foldedPlaceName(place.district));
  const named = exact.length > 0 ? exact : districts.filter((district) => matchesPlaceName(district.name, place.district));
  const inProvince = place.province
    ? named.filter((district) => matchesPlaceName(locations.getProvince(district.provinceCode)?.name ?? "", place.province!)) : named;
  const found = inProvince.length > 0 ? inProvince : named;
  if (found.length === 0) return { kind: "unknown" };
  const areas = (method === "home" ? [coverage.home] : method === "agency" ? [coverage.agency] : [coverage.home, coverage.agency]).filter((area) => area !== null);
  const covered = found.filter((district) => areas.some((area) => areaIncludes(area, district)));
  if (covered.length === 1) return { kind: "covered", code: covered[0]!.code };
  return { kind: covered.length === 0 ? "not_covered" : "several" };
}
