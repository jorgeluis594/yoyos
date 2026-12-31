import type { TFunction } from "i18next";
import { titleCase, type AreaSelection, type Locations } from "@shared/locations";

type CodeLists = Readonly<{ departmentCodes: readonly string[]; provinceCodes: readonly string[]; districtCodes: readonly string[] }>;
type AreaEntry = ReturnType<Locations["areaEntries"]>[number];
/** Contract and form codes are plain strings; parsing validates them against the catalog. An empty or invalid draft has no entries. */
export const toSelection = (lists: CodeLists, locations: Locations): AreaSelection => {
  const parsed = locations.parseAreaSelection(lists);
  return parsed.success ? parsed.data : { departmentCodes: [], provinceCodes: [], districtCodes: [] };
};

export const entryLabel = (entry: AreaEntry, t: TFunction, locations: Locations) =>
  entry.kind === "department" ? t("zoneEntryDepartment", { name: titleCase(entry.name) })
    : entry.kind === "province" ? t("zoneEntryProvince", { name: locations.provinceLabel(entry.code, entry.name) })
    : titleCase(locations.getDistrict(entry.code)?.name ?? entry.name);

/** The zone's entries in display order, separated by semicolons. */
export const zoneEntries = (zone: CodeLists, t: TFunction, locations: Locations) =>
  locations.areaEntries(toSelection(zone, locations)).map(entry => entryLabel(entry, t, locations)).join("; ");

type ZoneSelection = CodeLists & Readonly<{ id: string; name: string; enabled: boolean }>;
/** Districts the selection shares with each other enabled zone; disabled zones generate no rates. */
export const zoneOverlaps = (selection: CodeLists, zones: readonly ZoneSelection[], editingId: string | null, locations: Locations) => {
  const districtsOf = (lists: CodeLists) => locations.areaDistricts(toSelection(lists, locations));
  const covered = new Set(districtsOf(selection).map(district => district.code));
  return zones.filter(zone => zone.enabled && zone.id !== editingId)
    .map(zone => ({ name: zone.name, count: districtsOf(zone).filter(district => covered.has(district.code)).length }))
    .filter(overlap => overlap.count > 0);
};

/** Hermes has no reliable `Intl.ListFormat`, so the conjunction comes from the translations. */
export const overlapMessage = (overlaps: ReturnType<typeof zoneOverlaps>, t: TFunction) => {
  const items = overlaps.map((overlap, index) => t(index === 0 ? "zoneOverlapFirst" : "zoneOverlapRest", overlap));
  const list = items.length > 1 ? `${items.slice(0, -1).join(", ")} ${t("zoneOverlapAnd")} ${items[items.length - 1]}` : items[0];
  return t("zoneOverlap", { list, all: t(overlaps.length > 1 ? "zoneOverlapAll" : "zoneOverlapBoth") });
};
