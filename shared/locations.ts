import { countryCurrencies, type Country } from "@shared/country";
import { err, ok } from "@shared/functional";
import type { Department, DepartmentCode, District, DistrictCode, LocationCatalog, Province, ProvinceCode } from "@shared/location-catalog";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";

export type { Department, DepartmentCode, District, DistrictCode, Province, ProvinceCode } from "@shared/location-catalog";
export { matchesPlaceName } from "@shared/place-name";
export type AreaSelection = Readonly<{
  departmentCodes: readonly DepartmentCode[];
  provinceCodes: readonly ProvinceCode[];
  districtCodes: readonly DistrictCode[];
}>;
export type Area =
  | Readonly<{ kind: "department"; code: DepartmentCode }>
  | Readonly<{ kind: "province"; code: ProvinceCode }>
  | Readonly<{ kind: "district"; code: DistrictCode }>;
export type AreaSelectionError = Readonly<{
  code: "INVALID_AREA_SELECTION"; message: string;
  field: "departmentCodes" | "provinceCodes" | "districtCodes";
  reason: "empty" | "unknown" | "duplicate" | "covered";
}>;
export type DistrictError = Readonly<{ code: "INVALID_DISTRICT"; message: string }>;
/** The names a delivery snapshot or a courier file stores for a district. */
export type PlaceNames = Readonly<{ district: string; province: string; department: string }>;
export type DeliveryDistrict = PlaceNames & Readonly<{ country: Country; districtCode: DistrictCode }>;

/** The places of one country and the operations over them; `locationsFor` in shared/countries/locations.ts selects one. */
export type Locations = Readonly<ReturnType<typeof createLocations>>;

/** True when the place is at the last level of the hierarchy (district). */
export function isCompleteLocation(place: Area): boolean {
  return place.kind === "district";
}

const lowerWords = new Set(["de", "del", "la", "las", "los", "y"]);
/** Catalog names are uppercase; the product shows them capitalized. */
export const titleCase = (name: string) => name.toLocaleLowerCase("es").split(" ")
  .map((word, index) => index > 0 && lowerWords.has(word) ? word : word.charAt(0).toLocaleUpperCase("es") + word.slice(1)).join(" ");

/** Codes as callers hold them (core zones, contract zones); nothing is assumed to be canonical or in the catalog. */
export type LooseCodes = Readonly<{
  departmentCodes: Iterable<string>; provinceCodes: Iterable<string>; districtCodes: Iterable<string>;
}>;

type AreaSets = Readonly<{
  departments: ReadonlySet<string>; provinces: ReadonlySet<string>; districts: ReadonlySet<string>;
  touchedDepartments: ReadonlySet<string>; touchedProvinces: ReadonlySet<string>;
}>;

function single(options: readonly { code: string }[], kind: Area["kind"]): Area | null {
  return options.length === 1 ? { kind, code: options[0]!.code } as Area : null;
}

export function areaIncludes(selection: AreaSelection, district: District): boolean {
  return selection.departmentCodes.includes(district.departmentCode) || selection.provinceCodes.includes(district.provinceCode)
    || selection.districtCodes.includes(district.code);
}

export function createLocations(catalog: LocationCatalog) {
  const departments = catalog.departments;

  // Parents are read through these maps, never searched: area operations run inside locked transactions and on phones.
  const departmentByCode = new Map<string, Department>(departments.map(department => [department.code, department]));
  const provinceByCode = new Map<string, Province>(catalog.provinces.map(province => [province.code, province]));
  const districtByCode = new Map<string, District>(catalog.districts.map(district => [district.code, district]));
  // Hermes has no `Map.groupBy`.
  function groupByParent<Item>(items: readonly Item[], parentOf: (item: Item) => string): ReadonlyMap<string, readonly Item[]> {
    const groups = new Map<string, Item[]>();
    for (const item of items) {
      const group = groups.get(parentOf(item));
      if (group) group.push(item); else groups.set(parentOf(item), [item]);
    }
    return groups;
  }
  const provincesByDepartment = groupByParent(catalog.provinces, province => province.departmentCode);
  const districtsByProvince = groupByParent(catalog.districts, district => district.provinceCode);

  function getDepartment(code: string): Department | null {
    return departmentByCode.get(code) ?? null;
  }

  function getProvince(code: string): Province | null {
    return provinceByCode.get(code) ?? null;
  }

  function getProvinces(departmentCode: DepartmentCode): readonly Province[] {
    return provincesByDepartment.get(departmentCode) ?? [];
  }

  function getDistricts(provinceCode: ProvinceCode): readonly District[] {
    return districtsByProvince.get(provinceCode) ?? [];
  }

  function getDistrict(code: string): District | null {
    return districtByCode.get(code) ?? null;
  }

  /** A province as the product calls it. */
  const provinceLabel = (code: string, name: string) => catalog.commonProvinceNames[code] ?? titleCase(name);

  /** The names of a district and what contains it, as the product shows them: «San Isidro», «Arequipa», «Arequipa». */
  const districtPlaceNames = (place: PlaceNames & Readonly<{ districtCode: string }>): PlaceNames => ({
    district: titleCase(place.district),
    province: provinceLabel(getDistrict(place.districtCode)?.provinceCode ?? "", place.province),
    department: titleCase(place.department),
  });

  function parseDistrictCode(value: unknown): Result<DistrictCode, DistrictError> {
    const district = typeof value === "string" ? getDistrict(value) : null;
    return district ? ok(district.code) : err({ code: "INVALID_DISTRICT", message: "Select a district from the catalog" });
  }

  /** Catalog names of a district and its province and department, as stored in delivery locations. */
  function deliveryDistrict(code: DistrictCode): DeliveryDistrict | null {
    const district = getDistrict(code);
    const department = district && getDepartment(district.departmentCode);
    const province = district && getProvince(district.provinceCode);
    if (!district || !department || !province) return null;
    return { country: catalog.country, districtCode: district.code, district: district.name, province: province.name, department: department.name };
  }

  /** Validates codes against the catalog and the canonical rules: non-empty, no duplicates, no entry inside a complete parent. */
  function parseAreaSelection(value: unknown): Result<AreaSelection, AreaSelectionError> {
    const fail = (field: AreaSelectionError["field"], reason: AreaSelectionError["reason"]) =>
      err<AreaSelectionError>({ code: "INVALID_AREA_SELECTION", field, reason, message: `Invalid ${field}: ${reason}` });
    const source = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
    const codes = (field: AreaSelectionError["field"]) => Array.isArray(source[field]) ? source[field] as unknown[] : null;
    const departments = codes("departmentCodes");
    const provinceCodes = codes("provinceCodes");
    const districtCodes = codes("districtCodes");
    if (!departments) return fail("departmentCodes", "unknown");
    if (!provinceCodes) return fail("provinceCodes", "unknown");
    if (!districtCodes) return fail("districtCodes", "unknown");
    if (departments.length + provinceCodes.length + districtCodes.length === 0) return fail("districtCodes", "empty");
    if (departments.some(code => typeof code !== "string" || !getDepartment(code))) return fail("departmentCodes", "unknown");
    if (new Set(departments).size !== departments.length) return fail("departmentCodes", "duplicate");
    const completeDepartments = new Set<unknown>(departments);
    const provinceList = provinceCodes.map(code => typeof code === "string" ? getProvince(code) : null);
    if (provinceList.some(province => !province)) return fail("provinceCodes", "unknown");
    if (new Set(provinceCodes).size !== provinceCodes.length) return fail("provinceCodes", "duplicate");
    if (provinceList.some(province => completeDepartments.has(province!.departmentCode))) return fail("provinceCodes", "covered");
    const completeProvinces = new Set<unknown>(provinceCodes);
    const districtList = districtCodes.map(code => typeof code === "string" ? getDistrict(code) : null);
    if (districtList.some(district => !district)) return fail("districtCodes", "unknown");
    if (new Set(districtCodes).size !== districtCodes.length) return fail("districtCodes", "duplicate");
    if (districtList.some(district => completeDepartments.has(district!.departmentCode) || completeProvinces.has(district!.provinceCode)))
      return fail("districtCodes", "covered");
    return ok({ departmentCodes: departments as DepartmentCode[], provinceCodes: provinceCodes as ProvinceCode[], districtCodes: districtCodes as DistrictCode[] });
  }

  /** Every catalog district the selection covers, in catalog order; used to count and to intersect. */
  function areaDistricts(selection: AreaSelection): readonly District[] {
    return catalog.districts.filter(district => areaIncludes(selection, district));
  }

  /** Adds an area absorbing the entries it covers, or removes it with every entry inside it. */
  function selectArea(selection: AreaSelection, area: Area, selected: boolean): AreaSelection {
    const departmentOf = (province: ProvinceCode) => getProvince(province)?.departmentCode;
    const inside = (candidate: Area): boolean => {
      if (area.kind === "district") return candidate.kind === "district" && candidate.code === area.code;
      if (area.kind === "province") {
        if (candidate.kind === "department") return false;
        return candidate.kind === "province" ? candidate.code === area.code : getDistrict(candidate.code)?.provinceCode === area.code;
      }
      if (candidate.kind === "department") return candidate.code === area.code;
      return (candidate.kind === "province" ? departmentOf(candidate.code) : getDistrict(candidate.code)?.departmentCode) === area.code;
    };
    const kept = {
      departmentCodes: selection.departmentCodes.filter(code => !inside({ kind: "department", code })),
      provinceCodes: selection.provinceCodes.filter(code => !inside({ kind: "province", code })),
      districtCodes: selection.districtCodes.filter(code => !inside({ kind: "district", code })),
    };
    if (!selected) return kept;
    const district = area.kind === "district" ? getDistrict(area.code) : null;
    const province = area.kind === "province" ? getProvince(area.code) : null;
    const covered = (district && (selection.departmentCodes.includes(district.departmentCode) || selection.provinceCodes.includes(district.provinceCode)))
      || (province && selection.departmentCodes.includes(province.departmentCode));
    if (covered) return selection;
    return area.kind === "department" ? { ...kept, departmentCodes: [...kept.departmentCodes, area.code] }
      : area.kind === "province" ? { ...kept, provinceCodes: [...kept.provinceCodes, area.code] }
      : { ...kept, districtCodes: [...kept.districtCodes, area.code] };
  }

  /** Display order: departments, provinces, districts, each by name. */
  function areaEntries(selection: AreaSelection): readonly (Area & Readonly<{ name: string }>)[] {
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "es");
    return [
      ...selection.departmentCodes.map(code => ({ kind: "department" as const, code, name: getDepartment(code)?.name ?? code })).sort(byName),
      ...selection.provinceCodes.map(code => ({ kind: "province" as const, code, name: getProvince(code)?.name ?? code })).sort(byName),
      ...selection.districtCodes.map(code => ({ kind: "district" as const, code, name: getDistrict(code)?.name ?? code })).sort(byName),
    ];
  }

  /** The district's department, or null when the district is not in the catalog. */
  function departmentOfDistrict(code: string): DepartmentCode | null {
    return getDistrict(code)?.departmentCode ?? null;
  }

  /** Keeps the entries whose department is in `departments`; unknown codes are dropped. */
  function codesWithinDepartments(codes: LooseCodes, within: ReadonlySet<string>): LooseCodes {
    const departmentCodes: string[] = [];
    const provinceCodes: string[] = [];
    const districtCodes: string[] = [];
    for (const code of codes.departmentCodes) if (departmentByCode.has(code) && within.has(code)) departmentCodes.push(code);
    for (const code of codes.provinceCodes) if (within.has(provinceByCode.get(code)?.departmentCode ?? "")) provinceCodes.push(code);
    for (const code of codes.districtCodes) if (within.has(districtByCode.get(code)?.departmentCode ?? "")) districtCodes.push(code);
    return { departmentCodes, provinceCodes, districtCodes };
  }

  /** Drops unknown codes and duplicates and removes every entry inside a whole parent; linear in the codes received. */
  function canonicalArea(codes: LooseCodes): AreaSelection {
    const departmentSet = new Set<string>();
    for (const code of codes.departmentCodes) if (departmentByCode.has(code)) departmentSet.add(code);
    const provinceSet = new Set<string>();
    for (const code of codes.provinceCodes) {
      const province = provinceByCode.get(code);
      if (province && !departmentSet.has(province.departmentCode)) provinceSet.add(code);
    }
    const districtSet = new Set<string>();
    for (const code of codes.districtCodes) {
      const district = districtByCode.get(code);
      if (district && !departmentSet.has(district.departmentCode) && !provinceSet.has(district.provinceCode)) districtSet.add(code);
    }
    const sorted = (set: Set<string>) => [...set].sort();
    return {
      departmentCodes: sorted(departmentSet) as DepartmentCode[],
      provinceCodes: sorted(provinceSet) as ProvinceCode[],
      districtCodes: sorted(districtSet) as DistrictCode[],
    };
  }

  const areaSetsCache = new WeakMap<AreaSelection, AreaSets>();

  /** Sets built once per area object, so every later check is O(1) even in unmemoized event handlers. */
  function areaSets(area: AreaSelection): AreaSets {
    const cached = areaSetsCache.get(area);
    if (cached) return cached;
    const departments = new Set<string>(area.departmentCodes);
    const provinceSet = new Set<string>(area.provinceCodes);
    const districtSet = new Set<string>(area.districtCodes);
    const touchedDepartments = new Set<string>(departments);
    const touchedProvinces = new Set<string>(provinceSet);
    for (const code of provinceSet) {
      const province = provinceByCode.get(code);
      if (province) touchedDepartments.add(province.departmentCode);
    }
    for (const code of districtSet) {
      const district = districtByCode.get(code);
      if (district) { touchedDepartments.add(district.departmentCode); touchedProvinces.add(district.provinceCode); }
    }
    for (const department of departments) for (const province of provincesByDepartment.get(department) ?? []) touchedProvinces.add(province.code);
    const sets = { departments, provinces: provinceSet, districts: districtSet, touchedDepartments, touchedProvinces };
    areaSetsCache.set(area, sets);
    return sets;
  }

  /** Departments with at least one covered district, in catalog order. */
  function offeredDepartments(area: AreaSelection): readonly Department[] {
    const { touchedDepartments } = areaSets(area);
    return departments.filter(department => touchedDepartments.has(department.code));
  }

  /** Provinces of a department with at least one covered district, in catalog order. */
  function offeredProvinces(area: AreaSelection, departmentCode: string): readonly Province[] {
    const { touchedProvinces } = areaSets(area);
    return (provincesByDepartment.get(departmentCode) ?? []).filter(province => touchedProvinces.has(province.code));
  }

  /** Covered districts of a province, in catalog order. */
  function offeredDistricts(area: AreaSelection, provinceCode: string): readonly District[] {
    const { departments, provinces: provinceSet, districts: districtSet } = areaSets(area);
    const whole = provinceSet.has(provinceCode) || departments.has(provinceByCode.get(provinceCode)?.departmentCode ?? "");
    return (districtsByProvince.get(provinceCode) ?? []).filter(district => whole || districtSet.has(district.code));
  }

  /** Walks up from `place` (itself, then each parent) and returns the first place the area covers, or null. */
  function keepCoveredPlace(area: AreaSelection, place: Area): Area | null {
    const { departments, provinces: provinceSet, districts: districtSet, touchedDepartments, touchedProvinces } = areaSets(area);
    if (place.kind === "district") {
      const district = districtByCode.get(place.code);
      if (!district) return null;
      if (districtSet.has(place.code) || provinceSet.has(district.provinceCode) || departments.has(district.departmentCode)) return place;
      return keepCoveredPlace(area, { kind: "province", code: district.provinceCode });
    }
    if (place.kind === "province") {
      if (touchedProvinces.has(place.code)) return place;
      const province = provinceByCode.get(place.code);
      return province ? keepCoveredPlace(area, { kind: "department", code: province.departmentCode }) : null;
    }
    return touchedDepartments.has(place.code) ? place : null;
  }

  /** Below the deepest level set, fills each level with a single offered choice, top-down, and stops at the first with several. */
  function settleLocation(area: AreaSelection, location: Area | null):
    Readonly<{ location: Area | null; filled: "none" | "partial" | "complete" }> {
    let current = location;
    let filled = false;
    for (;;) {
      const next: Area | null | undefined =
        current === null ? single(offeredDepartments(area), "department")
        : current.kind === "department" ? single(offeredProvinces(area, current.code), "province")
        : current.kind === "province" ? single(offeredDistricts(area, current.code), "district")
        : null;
      if (!next) break;
      current = next;
      filled = true;
    }
    return { location: current, filled: !filled ? "none" : current && isCompleteLocation(current) ? "complete" : "partial" };
  }

  /** True when `next`, reported by the control for `level`, is a department or province the location did not already have; a clear or the same value is not. */
  function isNewUpperPlace(current: Area | null, next: Area | null, level: Area["kind"]): boolean {
    if (level === "district" || next?.kind !== level) return false;
    return next.code !== (current ? codeAtLevel(current, level) : null);
  }

  /** The code of the place or of its parent at that level; null when the place is above it. */
  function codeAtLevel(place: Area, level: "department" | "province"): string | null {
    if (place.kind === level) return place.code;
    if (place.kind === "department") return null;
    if (place.kind === "province") return level === "department" ? getProvince(place.code)?.departmentCode ?? null : null;
    const district = getDistrict(place.code);
    return (level === "department" ? district?.departmentCode : district?.provinceCode) ?? null;
  }

  /** False for a country that has two levels only. */
  const usesDistricts = catalog.districts.some(district => !district.standsForProvince);
  /** The district that stands for a province without a third level; null when the province has districts. */
  function wholeProvinceDistrict(provinceCode: string): DistrictCode | null {
    const [first] = districtsByProvince.get(provinceCode) ?? [];
    return first?.standsForProvince ? first.code : null;
  }

  return {
    country: catalog.country,
    currency: countryCurrencies[catalog.country],
    departments,
    usesDistricts,
    getDepartment,
    getProvince,
    getDistrict,
    getProvinces,
    getDistricts,
    wholeProvinceDistrict,
    provinceLabel,
    districtPlaceNames,
    parseDistrictCode,
    deliveryDistrict,
    parseAreaSelection,
    areaDistricts,
    selectArea,
    areaEntries,
    departmentOfDistrict,
    codesWithinDepartments,
    canonicalArea,
    offeredDepartments,
    offeredProvinces,
    offeredDistricts,
    keepCoveredPlace,
    settleLocation,
    isNewUpperPlace,
  } as const;
}
