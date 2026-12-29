import { getProvince, provinceLabel, titleCase, type District } from "@shared/locations";

/** «Miraflores, Arequipa»: the catalog's names as the product shows them. */
export function deliveryAreaText(district: District): string {
  const province = getProvince(district.provinceCode);
  return `${titleCase(district.name)}, ${province ? provinceLabel(province.code, province.name) : ""}`;
}
