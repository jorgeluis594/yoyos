import { getPeruProvinces, type PeruDistrict } from "@shared/peru-geography";
import { provinceLabel, titleCase } from "@core/app/components/zone-entries";

/** «Miraflores, Lima»: the catalog's names as the product shows them. */
export function deliveryAreaText(district: PeruDistrict): string {
  const province = getPeruProvinces(district.departmentCode).find(item => item.code === district.provinceCode);
  return `${titleCase(district.name)}, ${province ? provinceLabel(province.code, province.name) : ""}`;
}
