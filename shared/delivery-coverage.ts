import type { AreaSelection, Locations } from "@shared/locations";

/** A courier that can be shipped with, and the departments where it has active agencies. */
export type CoverageCourier = Readonly<{ id: string; departmentCodes: readonly string[] }>;
export type CourierCoverageZone = Readonly<{
  enabled: boolean; departmentCodes: readonly string[]; provinceCodes: readonly string[]; districtCodes: readonly string[];
  options: readonly (Readonly<{ enabled: boolean; method: "home" }> | Readonly<{ enabled: boolean; method: "agency"; courierId: string | null }>)[];
}>;
/** `null` means the method covers no place; it is never an empty selection. */
export type DeliveryCoverage = Readonly<{ home: AreaSelection | null; agency: AreaSelection | null }>;

type Collector = { departmentCodes: string[]; provinceCodes: string[]; districtCodes: string[] };
const collector = (): Collector => ({ departmentCodes: [], provinceCodes: [], districtCodes: [] });
const addCodes = (target: Collector, codes: Readonly<{ departmentCodes: Iterable<string>; provinceCodes: Iterable<string>; districtCodes: Iterable<string> }>) => {
  for (const code of codes.departmentCodes) target.departmentCodes.push(code);
  for (const code of codes.provinceCodes) target.provinceCodes.push(code);
  for (const code of codes.districtCodes) target.districtCodes.push(code);
};
const orNull = (area: AreaSelection): AreaSelection | null =>
  area.departmentCodes.length + area.provinceCodes.length + area.districtCodes.length > 0 ? area : null;

/**
 * Places each method covers, ignoring the method switches. Linear in the codes of the zones: each zone counts once per
 * method and canonicalization runs once per method. Agency coverage is bounded to the departments of the zone's couriers.
 */
export function courierCoverage(input: Readonly<{ zones: readonly CourierCoverageZone[]; couriers: readonly CoverageCourier[] }>,
  locations: Locations): DeliveryCoverage {
  const departmentsOf = new Map(input.couriers.map(courier => [courier.id, courier.departmentCodes]));
  return coverageOf(input.zones, locations, option => option.courierId === null ? [] : departmentsOf.get(option.courierId) ?? []);
}

type CoveredOption = Readonly<{ enabled: boolean; method: "home" | "agency" }>;
type CoveredZone<Option extends CoveredOption> = Readonly<{
  enabled: boolean; departmentCodes: readonly string[]; provinceCodes: readonly string[]; districtCodes: readonly string[]; options: readonly Option[];
}>;

function coverageOf<Option extends CoveredOption>(zones: readonly CoveredZone<Option>[], locations: Locations,
  departmentsOfOption: (option: Extract<Option, { method: "agency" }>) => readonly string[]): DeliveryCoverage {
  const home = collector();
  const agency = collector();
  const departments = new Set<string>();
  for (const zone of zones) {
    if (!zone.enabled) continue;
    departments.clear();
    if (zone.options.some(option => option.enabled && option.method === "home")) addCodes(home, zone);
    for (const option of zone.options) {
      if (!option.enabled || option.method !== "agency") continue;
      for (const department of departmentsOfOption(option as Extract<Option, { method: "agency" }>)) departments.add(department);
    }
    if (departments.size > 0) addCodes(agency, locations.codesWithinDepartments(zone, departments));
  }
  return { home: orNull(locations.canonicalArea(home)), agency: orNull(locations.canonicalArea(agency)) };
}
