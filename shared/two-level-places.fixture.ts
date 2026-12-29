import type { LocationCatalog } from "./location-catalog.js";
import { createLocations } from "./locations.js";

// A test-only country with two levels: each province holds one stand-in district, so the stored codes keep their shape.
export const twoLevelPlaces = createLocations({
  country: "CL", currency: "CLP", commonProvinceNames: {},
  departments: [{ code: "13", name: "METROPOLITANA" }],
  provinces: [{ code: "1301", name: "SANTIAGO", departmentCode: "13" }, { code: "1302", name: "CORDILLERA", departmentCode: "13" }],
  districts: [{ code: "130101", name: "SANTIAGO", provinceCode: "1301", departmentCode: "13", standsForProvince: true },
    { code: "130201", name: "CORDILLERA", provinceCode: "1302", departmentCode: "13", standsForProvince: true }],
} as unknown as LocationCatalog);
