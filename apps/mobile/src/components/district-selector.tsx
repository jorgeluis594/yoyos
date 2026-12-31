import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { titleCase, type DistrictCode, type Locations } from "@shared/locations";
import { countryContext, usePlaces } from "@mobile/components/places";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { LocationCombobox } from "@mobile/components/ui/location-combobox";
import { ThemedText } from "@mobile/components/themed-text";

// The catalog names are uppercase and the codes are never shown.
const named = (items: readonly Readonly<{ code: string; name: string }>[], label: (code: string, name: string) => string = (_, name) => titleCase(name)) =>
  items.map(item => ({ code: item.code, name: label(item.code, item.name) }));

type Props = Readonly<{ value: DistrictCode | null; onChange: (value: DistrictCode | null) => void; disabled?: boolean }>;

/** The place fields of the company's country; nothing when it has no catalog. */
export function DistrictSelector(props: Props) {
  const locations = usePlaces();
  return locations ? <CatalogSelector locations={locations} {...props} /> : null;
}

/** Two or three levels, as the country has: a province without a third level is a complete place. */
function CatalogSelector({ locations, value, onChange, disabled = false }: Props & Readonly<{ locations: Locations }>) {
  const { t } = useTranslation();
  const context = countryContext(locations);
  const { departments, getDistrict, getDistricts, getProvinces, provinceLabel, wholeProvinceDistrict } = locations;
  const selected = value ? getDistrict(value) : null;
  // The parents picked before a district is chosen.
  const [departmentCode, setDepartmentCode] = useState<string | null>(selected?.departmentCode ?? null);
  const [provinceCode, setProvinceCode] = useState<string | null>(selected?.provinceCode ?? null);
  const department = departments.find(item => item.code === departmentCode);
  const provinces = department ? getProvinces(department.code) : [];
  const province = provinces.find(item => item.code === provinceCode);
  const showDistrict = locations.usesDistricts && !(province && wholeProvinceDistrict(province.code));
  const place = value ? locations.deliveryDistrict(value) : null;
  const names = place && locations.districtPlaceNames(place);
  return <View style={styles.section}>
    <Field disabled={disabled} required><FieldLabel>{t("zoneDepartment", context)}</FieldLabel>
      <LocationCombobox testID="delivery-department" emptyText={t("placeNoResults")} options={named(departments)} value={departmentCode}
        onChange={code => { if (code === departmentCode) return; setDepartmentCode(code); setProvinceCode(null); onChange(null); }} />
    </Field>
    <Field disabled={disabled || !department} required><FieldLabel>{t("zoneProvince", context)}</FieldLabel>
      <LocationCombobox testID="delivery-province" emptyText={t("placeNoResults")} options={named(provinces, provinceLabel)} value={provinceCode}
        onChange={code => { if (code === provinceCode) return; setProvinceCode(code); onChange(code ? wholeProvinceDistrict(code) : null); }} />
    </Field>
    {showDistrict ? <Field disabled={disabled || !province} required><FieldLabel>{t("zoneDistrictChoice", context)}</FieldLabel>
      <LocationCombobox testID="delivery-district" emptyText={t("zoneDistrictEmpty", context)} options={named(province ? getDistricts(province.code) : [])} value={value}
        onChange={code => onChange(code ? getDistrict(code)?.code ?? null : null)} />
    </Field> : null}
    {names ? <ThemedText accessibilityLiveRegion="polite">{(showDistrict ? [names.district, names.province, names.department] : [names.province, names.department]).join(" · ")}</ThemedText> : null}
  </View>;
}
const styles = StyleSheet.create({ section: { gap: 12 } });
