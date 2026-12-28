import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { filterDistricts, getDistrict, getDistricts, getProvinces, departments, type DistrictCode } from "@shared/locations";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { Input } from "@mobile/components/ui/input";
import { ThemedText } from "@mobile/components/themed-text";

export function DistrictSelector({ value, onChange, disabled = false }: Readonly<{
  value: DistrictCode | null; onChange: (value: DistrictCode | null) => void; disabled?: boolean;
}>) {
  const { t } = useTranslation();
  const selected = value ? getDistrict(value) : null;
  const [departmentCode, setDepartmentCode] = useState<string | null>(selected?.departmentCode ?? null);
  const [provinceCode, setProvinceCode] = useState<string | null>(selected?.provinceCode ?? null);
  const [query, setQuery] = useState("");
  const department = departments.find(item => item.code === departmentCode);
  const provinces = department ? getProvinces(department.code) : [];
  const province = provinces.find(item => item.code === provinceCode);
  const districts = filterDistricts(province ? getDistricts(province.code) : [], query);
  return <View style={styles.section}>
    <Field disabled={disabled} required><FieldLabel>{t("zoneDepartment")}</FieldLabel>
      <OptionSelector testID="delivery-department" options={departments.map(item => ({ value: item.code, label: item.name }))} value={departmentCode}
        onValueChange={code => { setDepartmentCode(code); setProvinceCode(null); setQuery(""); onChange(null); }} />
    </Field>
    <Field disabled={disabled || !department} required><FieldLabel>{t("zoneProvince")}</FieldLabel>
      <OptionSelector testID="delivery-province" options={provinces.map(item => ({ value: item.code, label: item.name }))} value={provinceCode}
        onValueChange={code => { setProvinceCode(code); setQuery(""); onChange(null); }} />
    </Field>
    <Field disabled={disabled || !province}><FieldLabel>{t("zoneDistrictSearch")}</FieldLabel>
      <Input value={query} onChangeText={setQuery} accessibilityLabel={t("zoneDistrictSearch")} />
    </Field>
    <Field disabled={disabled || !province} required><FieldLabel>{t("zoneDistrictChoice")}</FieldLabel>
      <OptionSelector testID="delivery-district" value={districts.some(item => item.code === value) ? value : null}
        options={districts.map(item => ({ value: item.code, label: `${item.name} · ${item.code}` }))}
        onValueChange={code => onChange(code ? getDistrict(code)?.code ?? null : null)} />
    </Field>
    {province && districts.length === 0 ? <ThemedText type="small">{t("zoneDistrictEmpty")}</ThemedText> : null}
    {selected ? <ThemedText accessibilityLiveRegion="polite">{selected.name} · {getProvinces(selected.departmentCode).find(item => item.code === selected.provinceCode)?.name} · {departments.find(item => item.code === selected.departmentCode)?.name} · {selected.code}</ThemedText> : null}
  </View>;
}
const styles = StyleSheet.create({ section: { gap: 12 } });
