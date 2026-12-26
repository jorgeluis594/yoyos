/** Sign-in and sign-out reach the places through here: their store depends on the session that would have to import it. */
let clearPlaces: (() => void) | null = null;

/** Bound by the branches composition, which owns the store. */
export function bindWorkplaces(clear: () => void): void {
  clearPlaces = clear;
}

/** What was read belongs to the session before this one. */
export function forgetWorkplaces(): void {
  clearPlaces?.();
}
