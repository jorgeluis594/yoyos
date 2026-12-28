import type { TFunction } from "i18next";
import { getDistrict, parseAreaSelection, areaDistricts, areaEntries, provinceLabel, titleCase, type AreaSelection } from "@shared/locations";

type CodeLists = Readonly<{ departmentCodes: readonly string[]; provinceCodes: readonly string[]; districtCodes: readonly string[] }>;
type AreaEntry = ReturnType<typeof areaEntries>[number];
/** Contract and form codes are plain strings; parsing validates them against the catalog. An empty or invalid draft has no entries. */
export const toSelection = (lists: CodeLists): AreaSelection => {
  const parsed = parseAreaSelection(lists);
  return parsed.success ? parsed.data : { departmentCodes: [], provinceCodes: [], districtCodes: [] };
};

/** What «Quitar» names: the area itself, without «todos los distritos». */
export const entryName = (entry: AreaEntry, t: TFunction) =>
  entry.kind === "department" ? titleCase(entry.name)
    : entry.kind === "province" ? t("zoneEntryProvinceName", { name: provinceLabel(entry.code, entry.name) })
    : `${titleCase(getDistrict(entry.code)?.name ?? entry.name)} · ${entry.code}`;

export const entryLabel = (entry: AreaEntry, t: TFunction) =>
  entry.kind === "department" ? t("zoneEntryDepartment", { name: titleCase(entry.name) })
    : entry.kind === "province" ? t("zoneEntryProvince", { name: provinceLabel(entry.code, entry.name) })
    : `${titleCase(getDistrict(entry.code)?.name ?? entry.name)} · ${entry.code}`;

/** The zone's entries in display order, separated by semicolons. */
export const zoneEntries = (zone: CodeLists, t: TFunction) => areaEntries(toSelection(zone)).map(entry => entryLabel(entry, t)).join("; ");

type ZoneSelection = CodeLists & Readonly<{ id: string; name: string; enabled: boolean }>;
/** Districts the selection shares with each other enabled zone; disabled zones generate no rates. */
export const zoneOverlaps = (selection: CodeLists, zones: readonly ZoneSelection[], editingId: string | null) => {
  const covered = new Set(areaDistricts(toSelection(selection)).map(district => district.code));
  return zones.filter(zone => zone.enabled && zone.id !== editingId)
    .map(zone => ({ name: zone.name, count: areaDistricts(toSelection(zone)).filter(district => covered.has(district.code)).length }))
    .filter(overlap => overlap.count > 0);
};

/** Hermes has no reliable `Intl.ListFormat`, so the conjunction comes from the translations. */
export const overlapMessage = (overlaps: ReturnType<typeof zoneOverlaps>, t: TFunction) => {
  const items = overlaps.map((overlap, index) => t(index === 0 ? "zoneOverlapFirst" : "zoneOverlapRest", overlap));
  const list = items.length > 1 ? `${items.slice(0, -1).join(", ")} ${t("zoneOverlapAnd")} ${items[items.length - 1]}` : items[0];
  return t("zoneOverlap", { list, all: t(overlaps.length > 1 ? "zoneOverlapAll" : "zoneOverlapBoth") });
};
