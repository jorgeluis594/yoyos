import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { deliveryDistrict, departments, districtPlaceNames, getDistrict, getDistricts, getProvinces, provinceLabel, titleCase, type DistrictCode } from "@shared/locations";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { LocationCombobox } from "@mobile/components/ui/location-combobox";
import { ThemedText } from "@mobile/components/themed-text";

// The catalog names are uppercase and the codes are never shown.
const named = (items: readonly Readonly<{ code: string; name: string }>[], label: (code: string, name: string) => string = (_, name) => titleCase(name)) =>
  items.map(item => ({ code: item.code, name: label(item.code, item.name) }));

export function DistrictSelector({ value, onChange, disabled = false }: Readonly<{
  value: DistrictCode | null; onChange: (value: DistrictCode | null) => void; disabled?: boolean;
}>) {
  const { t } = useTranslation();
  const selected = value ? getDistrict(value) : null;
  // The parents picked before a district is chosen.
  const [departmentCode, setDepartmentCode] = useState<string | null>(selected?.departmentCode ?? null);
  const [provinceCode, setProvinceCode] = useState<string | null>(selected?.provinceCode ?? null);
  const department = departments.find(item => item.code === departmentCode);
  const provinces = department ? getProvinces(department.code) : [];
  const province = provinces.find(item => item.code === provinceCode);
  const place = value ? deliveryDistrict(value) : null;
  const names = place && districtPlaceNames(place);
  return <View style={styles.section}>
    <Field disabled={disabled} required><FieldLabel>{t("zoneDepartment")}</FieldLabel>
      <LocationCombobox testID="delivery-department" emptyText={t("placeNoResults")} options={named(departments)} value={departmentCode}
        onChange={code => { if (code === departmentCode) return; setDepartmentCode(code); setProvinceCode(null); onChange(null); }} />
    </Field>
    <Field disabled={disabled || !department} required><FieldLabel>{t("zoneProvince")}</FieldLabel>
      <LocationCombobox testID="delivery-province" emptyText={t("placeNoResults")} options={named(provinces, provinceLabel)} value={provinceCode}
        onChange={code => { if (code === provinceCode) return; setProvinceCode(code); onChange(null); }} />
    </Field>
    <Field disabled={disabled || !province} required><FieldLabel>{t("zoneDistrictChoice")}</FieldLabel>
      <LocationCombobox testID="delivery-district" emptyText={t("zoneDistrictEmpty")} options={named(province ? getDistricts(province.code) : [])} value={value}
        onChange={code => onChange(code ? getDistrict(code)?.code ?? null : null)} />
    </Field>
    {names ? <ThemedText accessibilityLiveRegion="polite">{names.district} · {names.province} · {names.department}</ThemedText> : null}
  </View>;
}
const styles = StyleSheet.create({ section: { gap: 12 } });
