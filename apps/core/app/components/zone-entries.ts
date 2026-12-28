import type { TFunction } from "i18next";
import { getDistrict, parseAreaSelection, areaDistricts, areaEntries, provinceLabel, titleCase, type AreaSelection } from "@shared/locations";

type CodeLists = Readonly<{ departmentCodes: readonly string[]; provinceCodes: readonly string[]; districtCodes: readonly string[] }>;
/** Contract and form codes are plain strings; parsing validates them against the catalog. An empty or invalid draft has no entries. */
export const toSelection = (lists: CodeLists): AreaSelection => {
  const parsed = parseAreaSelection(lists);
  return parsed.success ? parsed.data : { departmentCodes: [], provinceCodes: [], districtCodes: [] };
};

/** The zone's entries in display order, separated by semicolons. */
export const zoneEntries = (zone: CodeLists, t: TFunction) => areaEntries(toSelection(zone)).map(entry =>
  entry.kind === "department" ? t("deliveryZones.entryDepartment", { name: titleCase(entry.name) })
    : entry.kind === "province" ? t("deliveryZones.entryProvince", { name: provinceLabel(entry.code, entry.name) })
    : `${titleCase(getDistrict(entry.code)?.name ?? entry.name)} · ${entry.code}`).join("; ");

type ZoneSelection = CodeLists & Readonly<{ id: string; name: string; enabled: boolean }>;
/** Districts the selection shares with each other enabled zone; disabled zones generate no rates. */
export const zoneOverlaps = (selection: CodeLists, zones: readonly ZoneSelection[], editingId: string | null) => {
  const covered = new Set(areaDistricts(toSelection(selection)).map(district => district.code));
  return zones.filter(zone => zone.enabled && zone.id !== editingId)
    .map(zone => ({ name: zone.name, count: areaDistricts(toSelection(zone)).filter(district => covered.has(district.code)).length }))
    .filter(overlap => overlap.count > 0);
};
