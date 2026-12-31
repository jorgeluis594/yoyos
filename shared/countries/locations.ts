// The selection of the place catalog by country, apart from index.ts so pages without places do not load it.
// Relative imports: the country folders are read where @shared may not resolve.
import type { Locations } from "../locations.js";
import { peruPlaces } from "./peru/places.js";

const catalogs: readonly Locations[] = [peruPlaces];

/** The places of a country, or null when Yoyos has no catalog for it. */
export function locationsFor(country: string): Locations | null {
  return catalogs.find(locations => locations.country === country) ?? null;
}
