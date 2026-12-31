import { useId, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { titleCase, type Area, type AreaSelection, type Locations } from "@shared/locations";
import { searchPlaces } from "@shared/place-search";
import { countryContext, usePlaces } from "@core/app/components/places";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";

/** What a search result and a chip say: «Miraflores · distrito, Arequipa». */
export function placeLabel(area: Area, t: TFunction, locations: Locations): string {
  const { getDepartment, getDistrict, getProvince, provinceLabel } = locations;
  const context = countryContext(locations);
  if (area.kind === "department") return t("deliveryZones.placeDepartment", { ...context, name: titleCase(getDepartment(area.code)?.name ?? area.code) });
  if (area.kind === "province") {
    const province = getProvince(area.code);
    return t("deliveryZones.placeProvince", { ...context, name: provinceLabel(area.code, province?.name ?? area.code), department: titleCase(getDepartment(province?.departmentCode ?? "")?.name ?? "") });
  }
  const district = getDistrict(area.code);
  const province = district && getProvince(district.provinceCode);
  return t("deliveryZones.placeDistrict", { ...context, name: titleCase(district?.name ?? area.code), province: province ? provinceLabel(province.code, province.name) : "" });
}

const maxResults = 6;
const placeKey = (area: Area) => `${area.kind}-${area.code}`;
const samePlace = (a: Area, b: Area) => placeKey(a) === placeKey(b);

function PlaceSearch({ locations, id, invalid, onAdd }: Readonly<{ locations: Locations; id: string; invalid: boolean; onAdd: (area: Area) => void }>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const results = [...searchPlaces(locations, query, maxResults)];
  return <Combobox items={results} filteredItems={results} value={null} inputValue={query} open={open && query.trim().length >= 2} onOpenChange={setOpen} autoHighlight
    itemToStringLabel={(area: Area) => placeLabel(area, t, locations)} isItemEqualToValue={samePlace}
    onInputValueChange={(text, details) => { setQuery(details.reason === "input-change" ? text : ""); if (details.reason === "input-change") setOpen(true); }}
    onValueChange={(area: Area | null) => { if (area) { onAdd(area); setQuery(""); setOpen(false); } }}>
    <ComboboxInput id={id} showTrigger={false} placeholder={t("deliveryZones.placeSearch")} aria-invalid={invalid || undefined} />
    <ComboboxContent>
      <ComboboxEmpty>{t("deliveryZones.placeNoResults")}</ComboboxEmpty>
      <ComboboxList aria-label={t("deliveryZones.places")}>{(area: Area) =>
        <ComboboxItem key={placeKey(area)} value={area}>{placeLabel(area, t, locations)}</ComboboxItem>}</ComboboxList>
    </ComboboxContent>
  </Combobox>;
}

/** One search over departments, provinces and districts; the chosen places are chips above it. */
export function AreaSelector({ value, onChange, disabled = false, error }: Readonly<{
  value: AreaSelection; onChange: (value: AreaSelection) => void; disabled?: boolean; error?: string;
}>) {
  const { t } = useTranslation();
  const id = useId();
  const locations = usePlaces();
  if (!locations) return null;
  return <Field invalid={!!error} disabled={disabled}>
    <FieldLabel htmlFor={id}>{t("deliveryZones.places")}</FieldLabel>
    <ul className="flex flex-wrap gap-2 empty:hidden">{locations.areaEntries(value).map(entry => {
      const label = placeLabel(entry, t, locations);
      return <li key={placeKey(entry)} className="min-w-0"><Button type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left max-md:min-h-touch" disabled={disabled}
        aria-label={t("deliveryZones.removePlace", { name: label })} onClick={() => onChange(locations.selectArea(value, entry, false))}>{label}<X aria-hidden="true" /></Button></li>;
    })}</ul>
    <PlaceSearch locations={locations} id={id} invalid={!!error} onAdd={area => onChange(locations.selectArea(value, area, true))} />
    {error && <FieldError>{error}</FieldError>}
  </Field>;
}
