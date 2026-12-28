// The choice of the place catalog, apart from index.ts so pages without places do not load it.
// The annotation fails to compile if the two files choose different countries.
import type { LocationCatalog } from "../location-catalog.js";
import type { country } from "./index.js";
import { peruCatalog } from "./peru/geography.js";

export const locationCatalog: LocationCatalog<typeof country.code> = peruCatalog;
