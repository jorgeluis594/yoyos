import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { locationsFor } from "@shared/countries/locations";
import type { Locations } from "@shared/locations";

/** The places of the signed-in company; null when its country has no catalog, and then no place is shown. */
export function usePlaces(): Locations | null {
  const { state } = useAccess();
  return state.status === "ready" ? locationsFor(state.company.country) : null;
}

/**
 * Passed to `t` for the labels of the place levels: a translation with the country as context («zoneDistrictChoice_CL»: «Comuna»)
 * replaces the general one. Typed as empty because the strict keys only accept the contexts already written.
 */
export const countryContext = ({ country }: Locations): Record<never, never> => ({ context: country });
