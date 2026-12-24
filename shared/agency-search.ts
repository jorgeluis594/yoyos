/** What the search reads, of a catalog agency or a quoted one. */
type SearchableAgency = Readonly<{ name: string; address: string; location: Readonly<{ district: string; province: string }> }>;

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es").trim();

/** Agencies whose name, district, province or address contain the query, ignoring case and accents, in the given order. */
export function filterAgencies<Agency extends SearchableAgency>(agencies: readonly Agency[], query: string): readonly Agency[] {
  const term = normalize(query);
  return agencies.filter(agency => normalize(`${agency.name} ${agency.location.district} ${agency.location.province} ${agency.address}`).includes(term));
}
