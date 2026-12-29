import { useTranslation } from "react-i18next";
import { useId, useMemo, useState, type ReactNode } from "react";
import { LocationCombobox } from "@core/app/components/ui/location-combobox";
import { countryContext, usePlaces } from "@core/app/components/places";
import { titleCase, type Area, type AreaSelection, type DepartmentCode, type DistrictCode, type Locations, type ProvinceCode } from "@shared/locations";

// The catalog names are uppercase and the codes stay out of the options: codes only travel through the callbacks.
const named = (items: readonly { code: string; name: string }[], label: (code: string, name: string) => string = (_, name) => titleCase(name)) =>
  items.map(item => ({ code: item.code, name: label(item.code, item.name) }));

type LocationLevel = "department" | "province" | "district";

/** The codes of each level that a place fills: the levels below it stay empty. */
function levelsOf({ getProvince, getDistrict }: Locations, area: Area | null):
  Readonly<{ department: string | null; province: string | null; district: string | null }> {
  if (!area) return { department: null, province: null, district: null };
  if (area.kind === "department") return { department: area.code, province: null, district: null };
  if (area.kind === "province") return { department: getProvince(area.code)?.departmentCode ?? null, province: area.code, district: null };
  const district = getDistrict(area.code);
  return { department: district?.departmentCode ?? null, province: district?.provinceCode ?? null, district: area.code };
}

type LocationFieldsProps = Readonly<{
  value: Area | null;
  /** The level the person changed; the levels below arrive already cleared. Clearing reports the parent (or null) with the cleared level. */
  onChange: (next: Area | null, level: LocationLevel) => void;
  places?: AreaSelection;
  /** Checkout texts: a hint under the group title that describes only Departamento, and the empty text of each level. */
  texts?: Readonly<{ groupHint: string; noResults: Readonly<Record<LocationLevel, string>> }>;
  /** The group legend; absent = the delivery title. */
  title?: string;
  disabled?: boolean;
  /** Carries the hooks of the checkout themes; the seller views keep their own look. */
  themed?: boolean;
  /** A refused save marks the first level still empty (Departamento, then Provincia, then Distrito), the one the seller has to fill next. */
  invalid?: boolean;
}>;

/** The fields of the places of the screen's country; nothing when it has no catalog. */
export function LocationFields(props: LocationFieldsProps) {
  const locations = usePlaces();
  return locations ? <CatalogFields locations={locations} {...props} /> : null;
}

/**
 * The controlled levels of a delivery place: two or three, as the country has. `places` limits what it offers (absent = the whole country); it must keep its identity across
 * renders, because the option lists are memoized on it.
 */
function CatalogFields({ locations, value, onChange, places, texts, title, disabled = false, themed = false, invalid = false }:
  LocationFieldsProps & Readonly<{ locations: Locations }>) {
  const { t } = useTranslation();
  // A label may differ by country («Comuna» for «Distrito»): a translation with the country as context replaces the general one.
  const context = countryContext(locations);
  const { wholeProvinceDistrict } = locations;
  // The checkout themes lay these fields out as one group, like the buyer fields; the seller views keep their own layout.
  const fieldPart = themed ? { "data-store-part": "field" } : {};
  // Themed, the two columns are one field of the group, so its separator and padding stay one per row.
  const pair = (fields: ReactNode) => themed
    ? <div data-store-part="field" className="min-w-0"><div className="grid min-w-0 gap-3 grid-cols-2">{fields}</div></div>
    : <div className="grid min-w-0 gap-3 grid-cols-2">{fields}</div>;
  const group = (fields: ReactNode) => themed ? <div data-store-part="field-group" className="flex min-w-0 flex-col gap-3">{fields}</div> : fields;
  const id = useId();
  const { department, province, district } = levelsOf(locations, value);
  const showDistrict = locations.usesDistricts && !(province && wholeProvinceDistrict(province));
  /** A province without a third level is a complete place: it is reported as its district. */
  const asProvince = (code: string): Area => {
    const whole = wholeProvinceDistrict(code);
    return whole ? { kind: "district", code: whole } : { kind: "province", code: code as ProvinceCode };
  };
  // Options keep their identity across renders: base-ui reads a new selected object as a new choice and resets the typed query.
  const departmentOptions = useMemo(() => named(places ? locations.offeredDepartments(places) : locations.departments), [places, locations]);
  const provinceOptions = useMemo(() => {
    if (!department) return [];
    return named(places ? locations.offeredProvinces(places, department) : locations.getProvinces(department as DepartmentCode), locations.provinceLabel);
  }, [places, department, locations]);
  const districtOptions = useMemo(() => {
    if (!province) return [];
    return named(places ? locations.offeredDistricts(places, province) : locations.getDistricts(province as ProvinceCode));
  }, [places, province, locations]);
  const noResults = (level: LocationLevel) => texts?.noResults[level] ?? t("districtSelector.noResults");
  const asArea = (kind: "department" | "province", code: string | null): Area | null =>
    code ? { kind, code } as Area : null;
  const hintId = `${id}-hint`;
  const marked: LocationLevel | null = !invalid ? null : !department ? "department" : !province ? "province" : !district && showDistrict ? "district" : null;
  return <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
    <legend className="mb-3 font-medium">{title ?? t("districtSelector.deliveryTitle", context)}</legend>
    {texts && <p id={hintId} className="text-sm text-muted-foreground">{texts.groupHint}</p>}
    {group(<>
    {pair(<>
      <div className="flex min-w-0 flex-col gap-1.5">
        <LocationCombobox emptyText={noResults("department")} id={`${id}-department`} label={t("districtSelector.department", context)} placeholder={t("districtSelector.selectDepartment", context)}
          describedBy={texts ? hintId : undefined} invalid={marked === "department"}
          options={departmentOptions} value={department} onChange={code => { if (code === department) return; onChange(asArea("department", code), "department"); }} />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <LocationCombobox emptyText={noResults("province")} id={`${id}-province`} label={t("districtSelector.province", context)} placeholder={t("districtSelector.selectProvince", context)} disabled={!department} invalid={marked === "province"}
          options={provinceOptions} value={province} onChange={code => { if (code === province) return; onChange(code ? asProvince(code) : asArea("department", department), code && wholeProvinceDistrict(code) ? "district" : "province"); }} />
      </div>
    </>)}
    {showDistrict && <div {...fieldPart} className="flex flex-col gap-1.5">
      <LocationCombobox emptyText={noResults("district")} id={`${id}-district`} label={t("districtSelector.district", context)} placeholder={province ? t("districtSelector.selectDistrict", context) : t("districtSelector.pickParents", context)}
        disabled={!province} invalid={marked === "district"} describedBy={texts ? undefined : hintId} options={districtOptions} value={district}
        onChange={code => { if (code === district) return; onChange(code ? { kind: "district", code: code as DistrictCode } : asArea("province", province), "district"); }}>
        {!texts && <p id={hintId} className="text-sm text-muted-foreground">{t("districtSelector.help", context)}</p>}
      </LocationCombobox>
    </div>}
    </>)}
  </fieldset>;
}

export function DistrictSelector({ value, onChange, title, disabled = false, themed = false, invalid = false }: Readonly<{
  value: DistrictCode | null; onChange: (value: DistrictCode | null) => void; disabled?: boolean; title?: string;
  /** A refused save marks the first empty level. */
  invalid?: boolean;
  /** Carries the hooks of the checkout themes; the seller views keep their own look. */
  themed?: boolean;
}>) {
  // The chosen district comes from `value`; while it is null, the parents picked so far live here.
  const [partial, setPartial] = useState<Area | null>(null);
  const locations = usePlaces();
  const area: Area | null = value ? { kind: "district", code: value } : partial?.kind === "district" ? parentOf(locations, partial) : partial;
  return <LocationFields value={area} title={title} disabled={disabled} themed={themed} invalid={invalid}
    onChange={next => { setPartial(next); onChange(next?.kind === "district" ? next.code : null); }} />;
}

/** The place left once a district is cleared from outside: its province, or its department when the province was the whole choice. */
function parentOf(locations: Locations | null, area: Extract<Area, { kind: "district" }>): Area | null {
  const district = locations?.getDistrict(area.code);
  if (!district) return null;
  return district.standsForProvince ? { kind: "department", code: district.departmentCode as DepartmentCode }
    : { kind: "province", code: district.provinceCode };
}
