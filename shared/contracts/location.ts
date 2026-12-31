import { z } from "zod";
import { countries } from "@shared/country";
import type { AreaSelection } from "@shared/locations";

// Shapes only, the same for every country: the codes as the database holds them. Which ones exist is decided by the
// places of the company's country, in the domain.
export const departmentCodeSchema = z.string().regex(/^\d{2}$/);
export const provinceCodeSchema = z.string().regex(/^\d{4}$/);
export const districtCodeSchema = z.string().regex(/^\d{6}$/);
export const areaSelectionSchema = z.strictObject({
  departmentCodes: z.array(departmentCodeSchema).max(100), provinceCodes: z.array(provinceCodeSchema).max(1000),
  districtCodes: z.array(districtCodeSchema).max(10000),
// An empty selection covers nothing. The brands only say these are codes; the domain checks they exist.
}).refine(value => value.departmentCodes.length + value.provinceCodes.length + value.districtCodes.length > 0).transform(value => value as unknown as AreaSelection);
export const deliveryDistrictSchema = z.strictObject({
  country: z.enum(countries), districtCode: districtCodeSchema,
  district: z.string().trim().min(1).max(120), province: z.string().trim().min(1).max(120), department: z.string().trim().min(1).max(120),
});
export type DeliveryDistrictContract = z.infer<typeof deliveryDistrictSchema>;
