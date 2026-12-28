import { useTranslation } from "react-i18next";
import { useId, useMemo, useState, type ReactNode } from "react";
import { LocationCombobox } from "@core/app/components/ui/location-combobox";
import {
  getDistrict, getDistricts, getProvince, getProvinces, offeredDepartments, offeredDistricts, offeredProvinces, departments,
  provinceLabel, titleCase, type Area, type AreaSelection, type DepartmentCode, type DistrictCode, type ProvinceCode,
} from "@shared/locations";

// The catalog names are uppercase and the codes stay out of the options: codes only travel through the callbacks.
const named = (items: readonly { code: string; name: string }[], label: (code: string, name: string) => string = (_, name) => titleCase(name)) =>
  items.map(item => ({ code: item.code, name: label(item.code, item.name) }));

type LocationLevel = "department" | "province" | "district";

/** The codes of each level that a place fills: the levels below it stay empty. */
function levelsOf(area: Area | null): Readonly<{ department: string | null; province: string | null; district: string | null }> {
  if (!area) return { department: null, province: null, district: null };
  if (area.kind === "department") return { department: area.code, province: null, district: null };
  if (area.kind === "province") return { department: getProvince(area.code)?.departmentCode ?? null, province: area.code, district: null };
  const district = getDistrict(area.code);
  return { department: district?.departmentCode ?? null, province: district?.provinceCode ?? null, district: area.code };
}

/**
 * The three controlled levels of a delivery place. `places` limits what it offers (absent = the whole country); it must keep its identity across
 * renders, because the option lists are memoized on it.
 */
export function LocationFields({ value, onChange, places, texts, title, disabled = false, themed = false, invalid = false }: Readonly<{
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
}>) {
  const { t } = useTranslation();
  // The checkout themes lay these fields out as one group, like the buyer fields; the seller views keep their own layout.
  const fieldPart = themed ? { "data-store-part": "field" } : {};
  // Themed, the two columns are one field of the group, so its separator and padding stay one per row.
  const pair = (fields: ReactNode) => themed
    ? <div data-store-part="field" className="min-w-0"><div className="grid min-w-0 gap-3 grid-cols-2">{fields}</div></div>
    : <div className="grid min-w-0 gap-3 grid-cols-2">{fields}</div>;
  const group = (fields: ReactNode) => themed ? <div data-store-part="field-group" className="flex min-w-0 flex-col gap-3">{fields}</div> : fields;
  const id = useId();
  const { department, province, district } = levelsOf(value);
  // Options keep their identity across renders: base-ui reads a new selected object as a new choice and resets the typed query.
  const departmentOptions = useMemo(() => named(places ? offeredDepartments(places) : departments), [places]);
  const provinceOptions = useMemo(() => {
    if (!department) return [];
    return named(places ? offeredProvinces(places, department) : getProvinces(department as DepartmentCode), provinceLabel);
  }, [places, department]);
  const districtOptions = useMemo(() => {
    if (!province) return [];
    return named(places ? offeredDistricts(places, province) : getDistricts(province as ProvinceCode));
  }, [places, province]);
  const noResults = (level: LocationLevel) => texts?.noResults[level] ?? t("districtSelector.noResults");
  const asArea = (kind: "department" | "province", code: string | null): Area | null =>
    code ? { kind, code } as Area : null;
  const hintId = `${id}-hint`;
  const marked: LocationLevel | null = !invalid ? null : !department ? "department" : !province ? "province" : !district ? "district" : null;
  return <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
    <legend className="mb-3 font-medium">{title ?? t("districtSelector.deliveryTitle")}</legend>
    {texts && <p id={hintId} className="text-sm text-muted-foreground">{texts.groupHint}</p>}
    {group(<>
    {pair(<>
      <div className="flex min-w-0 flex-col gap-1.5">
        <LocationCombobox emptyText={noResults("department")} id={`${id}-department`} label={t("districtSelector.department")} placeholder={t("districtSelector.selectDepartment")}
          describedBy={texts ? hintId : undefined} invalid={marked === "department"}
          options={departmentOptions} value={department} onChange={code => { if (code === department) return; onChange(asArea("department", code), "department"); }} />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <LocationCombobox emptyText={noResults("province")} id={`${id}-province`} label={t("districtSelector.province")} placeholder={t("districtSelector.selectProvince")} disabled={!department} invalid={marked === "province"}
          options={provinceOptions} value={province} onChange={code => { if (code === province) return; onChange(code ? asArea("province", code) : asArea("department", department), "province"); }} />
      </div>
    </>)}
    <div {...fieldPart} className="flex flex-col gap-1.5">
      <LocationCombobox emptyText={noResults("district")} id={`${id}-district`} label={t("districtSelector.district")} placeholder={province ? t("districtSelector.selectDistrict") : t("districtSelector.pickParents")}
        disabled={!province} invalid={marked === "district"} describedBy={texts ? undefined : hintId} options={districtOptions} value={district}
        onChange={code => { if (code === district) return; onChange(code ? { kind: "district", code: code as DistrictCode } : asArea("province", province), "district"); }}>
        {!texts && <p id={hintId} className="text-sm text-muted-foreground">{t("districtSelector.help")}</p>}
      </LocationCombobox>
    </div>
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
  const area: Area | null = value ? { kind: "district", code: value } : partial?.kind === "district" ? parentOf(partial) : partial;
  return <LocationFields value={area} title={title} disabled={disabled} themed={themed} invalid={invalid}
    onChange={next => { setPartial(next); onChange(next?.kind === "district" ? next.code : null); }} />;
}

function parentOf(area: Extract<Area, { kind: "district" }>): Area | null {
  const province = getDistrict(area.code)?.provinceCode;
  return province && getProvince(province) ? { kind: "province", code: province } : null;
}
