// Apart from locations.ts so a control that only matches names does not load the place catalog.

/** A name as typed searches compare it: without case, accents or outer spaces. */
export const foldedPlaceName = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es").trim();

/** Accent- and case-insensitive match on the name only. */
export function matchesPlaceName(name: string, query: string): boolean {
  return foldedPlaceName(name).includes(foldedPlaceName(query));
}
