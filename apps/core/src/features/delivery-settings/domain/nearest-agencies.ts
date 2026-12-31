import type { DistrictCode, Locations } from "@shared/locations";
import type { DeliveryAgency } from "@core/src/features/delivery-settings/domain/delivery-agency";

export type AgencyLevel = "district" | "province" | "department";
export type NearestAgencies<Agency> = Readonly<{ level: AgencyLevel; agencies: readonly [Agency, ...Agency[]] }>;

/**
 * The proximity rule: the agencies in the destination district; if none, in its province; if none, in its department. Levels are never mixed.
 * Null when there is none in the department. Order is kept.
 */
export function nearestAgencies<Agency extends Pick<DeliveryAgency, "districtCode">>(agencies: readonly Agency[],
  districtCode: DistrictCode, locations: Locations): NearestAgencies<Agency> | null {
  const { getDistrict } = locations;
  const destination = getDistrict(districtCode);
  if (!destination) return null;
  const within: readonly (readonly [AgencyLevel, (code: string) => boolean])[] = [
    ["district", code => code === destination.code],
    ["province", code => getDistrict(code)?.provinceCode === destination.provinceCode],
    ["department", code => getDistrict(code)?.departmentCode === destination.departmentCode],
  ];
  for (const [level, matches] of within) {
    const [first, ...rest] = agencies.filter(agency => matches(agency.districtCode));
    if (first) return { level, agencies: [first, ...rest] };
  }
  return null;
}
