import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { titleCase, type Area, type AreaSelection, type Locations } from "@shared/locations";
import { countryContext, usePlaces } from "@mobile/components/places";
import { searchPlaces } from "@shared/place-search";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { ListRow } from "@mobile/components/ui/list-row";

const maxResults = 6;
/** What a search result and a chip say: «Miraflores · distrito, Arequipa». */
export function placeLabel(area: Area, t: TFunction, locations: Locations) {
  const { getDepartment, getDistrict, getProvince, provinceLabel } = locations;
  const context = countryContext(locations);
  if (area.kind === "department") return t("placeDepartment", { ...context, name: titleCase(getDepartment(area.code)?.name ?? area.code) });
  if (area.kind === "province") {
    const province = getProvince(area.code);
    return t("placeProvince", { ...context, name: provinceLabel(area.code, province?.name ?? area.code), department: titleCase(getDepartment(province?.departmentCode ?? "")?.name ?? "") });
  }
  const district = getDistrict(area.code);
  const province = district && getProvince(district.provinceCode);
  return t("placeDistrict", { ...context, name: titleCase(district?.name ?? area.code), province: province ? provinceLabel(province.code, province.name) : "" });
}

type AreaSelectorProps = Readonly<{ value: AreaSelection; onChange: (value: AreaSelection) => void; disabled?: boolean; error?: string }>;

/** The place search of the company's country; nothing when it has no catalog. */
export function AreaSelector(props: AreaSelectorProps) {
  const locations = usePlaces();
  return locations ? <CatalogAreaSelector locations={locations} {...props} /> : null;
}

/** One search over departments, provinces and districts; the chosen places are chips above it. */
function CatalogAreaSelector({ locations, value, onChange, disabled = false, error }: AreaSelectorProps & Readonly<{ locations: Locations }>) {
  const { t } = useTranslation();
  const { areaEntries, selectArea } = locations;
  const [query, setQuery] = useState("");
  const results = searchPlaces(locations, query, maxResults);
  return <View style={styles.section}>
    <Field invalid={!!error} disabled={disabled}><FieldLabel>{t("zonesPlaces")}</FieldLabel>
      <View style={styles.chips}>{areaEntries(value).map(entry => {
        const label = placeLabel(entry, t, locations);
        return <Button key={`${entry.kind}-${entry.code}`} variant="outline" disabled={disabled} accessibilityLabel={t("zoneDistrictRemove", { name: label })}
          onPress={() => onChange(selectArea(value, entry, false))}>{`${label}  ×`}</Button>;
      })}</View>
      <Input accessibilityLabel={t("placeSearch")} placeholder={t("placeSearch")} value={query} onChangeText={setQuery} />
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
    {results.map(place => <ListRow key={`${place.kind}-${place.code}`} title={placeLabel(place, t, locations)} trailing={<View />}
      onPress={() => { if (!disabled) { onChange(selectArea(value, place, true)); setQuery(""); } }} />)}
    {query.trim().length >= 2 && results.length === 0 ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("placeNoResults")}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 12 }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 } });
