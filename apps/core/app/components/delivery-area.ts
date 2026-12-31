import { titleCase, type District, type Locations } from "@shared/locations";

/** «Miraflores, Arequipa»: the catalog's names as the product shows them. */
export function deliveryAreaText(district: District, { getProvince, provinceLabel }: Locations): string {
  const province = getProvince(district.provinceCode);
  return `${titleCase(district.name)}, ${province ? provinceLabel(province.code, province.name) : ""}`;
}
