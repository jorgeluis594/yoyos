import { createContext, useContext, type ReactNode } from "react";
import { locationsFor } from "@shared/countries/locations";
import type { Locations } from "@shared/locations";

/** The places of the company the screen belongs to; null when its country has no catalog, and then no place is shown. */
export const PlacesContext = createContext<Locations | null>(null);

export const usePlaces = () => useContext(PlacesContext);

/** Screens with places are wrapped with the company's country; on the public checkout, the one of the store that owns the order. */
export function CountryPlaces({ country, children }: Readonly<{ country: string | null; children: ReactNode }>) {
  return <PlacesContext value={country ? locationsFor(country) : null}>{children}</PlacesContext>;
}

/**
 * Passed to `t` for the labels of the place levels: a translation with the country as context («district_CL»: «Comuna»)
 * replaces the general one. Typed as empty because the strict keys only accept the contexts already written.
 */
export const countryContext = ({ country }: Locations): Record<never, never> => ({ context: country });
