// Peru's place catalog. A code holds its parents' codes (2, 4 and 6 digits), a fact only this file relies on to build it.
import type { DepartmentCode, DistrictCode, LocationCatalog, ProvinceCode } from "../../location-catalog.js";
import { peruLocations } from "./geography-2026.js";
import { peru } from "./settings.js";

export const peruCatalog: LocationCatalog<typeof peru.code> = {
  country: peru.code,
  departments: peruLocations
    .filter(([code]) => code.endsWith("0000"))
    .map(([code, name]) => ({ code: code.slice(0, 2) as DepartmentCode, name })),
  provinces: peruLocations
    .filter(([code]) => code.endsWith("00") && !code.endsWith("0000"))
    .map(([code, name]) => ({ code: code.slice(0, 4) as ProvinceCode, name, departmentCode: code.slice(0, 2) as DepartmentCode })),
  districts: peruLocations
    .filter(([code]) => !code.endsWith("00"))
    .map(([code, name]) => ({ code: code as DistrictCode, name,
      provinceCode: code.slice(0, 4) as ProvinceCode, departmentCode: code.slice(0, 2) as DepartmentCode })),
  codePatterns: { department: /^\d{2}$/, province: /^\d{4}$/, district: /^\d{6}$/ },
  // The catalog names province 1501 "Lima Metropolitana"; the product calls it Lima.
  commonProvinceNames: { "1501": "Lima" },
};
