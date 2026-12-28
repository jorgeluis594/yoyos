import { useId, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { getDepartment, getDistrict, getProvince, areaEntries, selectArea, type Area, type AreaSelection, provinceLabel, titleCase } from "@shared/locations";
import { searchPlaces } from "@shared/place-search";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";

/** What a search result and a chip say: «Miraflores · distrito, Arequipa». */
export function placeLabel(area: Area, t: TFunction): string {
  if (area.kind === "department") return t("deliveryZones.placeDepartment", { name: titleCase(getDepartment(area.code)?.name ?? area.code) });
  if (area.kind === "province") {
    const province = getProvince(area.code);
    return t("deliveryZones.placeProvince", { name: provinceLabel(area.code, province?.name ?? area.code), department: titleCase(getDepartment(province?.departmentCode ?? "")?.name ?? "") });
  }
  const district = getDistrict(area.code);
  const province = district && getProvince(district.provinceCode);
  return t("deliveryZones.placeDistrict", { name: titleCase(district?.name ?? area.code), province: province ? provinceLabel(province.code, province.name) : "" });
}

const maxResults = 6;
const placeKey = (area: Area) => `${area.kind}-${area.code}`;
const samePlace = (a: Area, b: Area) => placeKey(a) === placeKey(b);

function PlaceSearch({ id, invalid, onAdd }: Readonly<{ id: string; invalid: boolean; onAdd: (area: Area) => void }>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const results = [...searchPlaces(query, maxResults)];
  return <Combobox items={results} filteredItems={results} value={null} inputValue={query} open={open && query.trim().length >= 2} onOpenChange={setOpen} autoHighlight
    itemToStringLabel={(area: Area) => placeLabel(area, t)} isItemEqualToValue={samePlace}
    onInputValueChange={(text, details) => { setQuery(details.reason === "input-change" ? text : ""); if (details.reason === "input-change") setOpen(true); }}
    onValueChange={(area: Area | null) => { if (area) { onAdd(area); setQuery(""); setOpen(false); } }}>
    <ComboboxInput id={id} showTrigger={false} placeholder={t("deliveryZones.placeSearch")} aria-invalid={invalid || undefined} />
    <ComboboxContent>
      <ComboboxEmpty>{t("deliveryZones.placeNoResults")}</ComboboxEmpty>
      <ComboboxList aria-label={t("deliveryZones.places")}>{(area: Area) =>
        <ComboboxItem key={placeKey(area)} value={area}>{placeLabel(area, t)}</ComboboxItem>}</ComboboxList>
    </ComboboxContent>
  </Combobox>;
}

/** One search over departments, provinces and districts; the chosen places are chips above it. */
export function AreaSelector({ value, onChange, disabled = false, error }: Readonly<{
  value: AreaSelection; onChange: (value: AreaSelection) => void; disabled?: boolean; error?: string;
}>) {
  const { t } = useTranslation();
  const id = useId();
  return <Field invalid={!!error} disabled={disabled}>
    <FieldLabel htmlFor={id}>{t("deliveryZones.places")}</FieldLabel>
    <ul className="flex flex-wrap gap-2 empty:hidden">{areaEntries(value).map(entry => {
      const label = placeLabel(entry, t);
      return <li key={placeKey(entry)} className="min-w-0"><Button type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left max-md:min-h-touch" disabled={disabled}
        aria-label={t("deliveryZones.removePlace", { name: label })} onClick={() => onChange(selectArea(value, entry, false))}>{label}<X aria-hidden="true" /></Button></li>;
    })}</ul>
    <PlaceSearch id={id} invalid={!!error} onAdd={area => onChange(selectArea(value, area, true))} />
    {error && <FieldError>{error}</FieldError>}
  </Field>;
}
