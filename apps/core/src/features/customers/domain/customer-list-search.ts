/** A search text that filters the «Clientes» list: trimmed, inner whitespace collapsed, 3 to 120 characters. */
export type CustomerListSearch = string & { readonly __brand: "CustomerListSearch" };
/** The terms one search text produces. A null term does not search that field. */
export type CustomerSearchTerms = Readonly<{ name: string; documentPrefix: string | null; phoneDigits: string | null }>;
export type CustomerListFilter =
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "search"; search: CustomerListSearch }>
  | Readonly<{ kind: "no_match" }>;

export const customerListSearchMinLength = 3;
export const customerListSearchMaxLength = 120;

/** Trimmed and with inner whitespace collapsed. Absent or under 3 characters: all. Over 120 (only a hand-typed address; the field caps at 120): no_match. Total, never fails. */
export function customerListFilter(raw: string | undefined): CustomerListFilter {
  const text = (raw ?? "").trim().replace(/\s+/g, " ");
  if (text.length < customerListSearchMinLength) return { kind: "all" };
  if (text.length > customerListSearchMaxLength) return { kind: "no_match" };
  return { kind: "search", search: text as CustomerListSearch };
}

/**
 * name: the text itself.
 * documentPrefix: spaces removed and uppercased, when it is 1..12 letters or digits.
 * phoneDigits: spaces, "+" and "-" removed, when only digits remain and there are at least 3.
 */
export function customerSearchTerms(search: CustomerListSearch): CustomerSearchTerms {
  const compact = search.replace(/\s+/g, "").toUpperCase();
  const digits = search.replace(/[\s+-]/g, "");
  return {
    name: search,
    documentPrefix: /^[A-Z0-9]{1,12}$/.test(compact) ? compact : null,
    phoneDigits: /^\d{3,}$/.test(digits) ? digits : null,
  };
}
