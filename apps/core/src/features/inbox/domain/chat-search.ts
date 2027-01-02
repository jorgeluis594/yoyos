/** A term of digits and the signs of a number is compared with the number; anything else with the name and the username. */
export type ChatSearch = Readonly<{ kind: "name"; term: string } | { kind: "phone"; digits: string }>;

export function chatSearch(raw: string | null): ChatSearch | null {
  const term = raw?.trim() ?? "";
  if (!term) return null;
  const digits = term.replace(/\D/g, "");
  return digits && /^[\d\s+\-()[\]]+$/.test(term) ? { kind: "phone", digits } : { kind: "name", term };
}
