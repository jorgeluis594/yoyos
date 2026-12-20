/** An agency address as the buyer reads it: the street part and the catalog's optional reference. */
export type AgencyAddress = Readonly<{ street: string; reference: string | null }>;

// The catalog keeps the reference inside the free-text address after ", REF."; the text is never rewritten, only cut there.
const referenceMark = /,\s*REF\.\s*/i;

export function splitAgencyAddress(address: string): AgencyAddress {
  const match = referenceMark.exec(address);
  if (!match) return { street: address, reference: null };
  const street = address.slice(0, match.index).trim();
  const reference = address.slice(match.index + match[0].length).trim();
  return street && reference ? { street, reference } : { street: address, reference: null };
}
