import { z } from "zod";
import { catalogSize, codePatterns, locationCountry, parseAreaSelection } from "@shared/locations";

export const departmentCodeSchema = z.string().regex(codePatterns.department);
export const provinceCodeSchema = z.string().regex(codePatterns.province);
export const districtCodeSchema = z.string().regex(codePatterns.district);
/** Canonical catalog selection; the caps are the catalog's size. */
export const areaSelectionSchema = z.strictObject({
  departmentCodes: z.array(departmentCodeSchema).max(catalogSize.departments), provinceCodes: z.array(provinceCodeSchema).max(catalogSize.provinces),
  districtCodes: z.array(districtCodeSchema).max(catalogSize.districts),
}).transform((value, context) => {
  const parsed = parseAreaSelection(value);
  if (parsed.success) return parsed.data;
  context.issues.push({ code: "custom", input: value, path: [parsed.error.field], message: parsed.error.message });
  return z.NEVER;
});
export const deliveryDistrictSchema = z.strictObject({
  country: z.literal(locationCountry), districtCode: districtCodeSchema,
  district: z.string().trim().min(1).max(120), province: z.string().trim().min(1).max(120), department: z.string().trim().min(1).max(120),
});
export type DeliveryDistrictContract = z.infer<typeof deliveryDistrictSchema>;
