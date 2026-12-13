// Category rules both apps apply: the name cleanup and the chips of the «Categorías» card, its search and what a save sends.

/** Initial values, adjustable. Constants, not environment variables: the web bundle validates with them too. */
export const categoryLimits = { nameLength: 40, perProduct: 10, perCompany: 100 } as const;

/** Trimmed, inner whitespace collapsed. */
export function cleanCategoryName(raw: string): string {
  return raw.trim().replace(/\s+/gu, " ");
}

/** Lowercase, without combining marks. Why: the uniqueness key and the comparison; never shown. */
export function normalizeCategoryName(name: string): string {
  return cleanCategoryName(name).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** One chip: a stored category (`id`) or a name the save will create or reuse (`id` null). */
export type CategoryChip = Readonly<{ id: string | null; name: string }>;
export type CategoryOption = Readonly<{ kind: "existing"; id: string; name: string }> | Readonly<{ kind: "create"; name: string }>;
export type CategorySearch =
  /** Nothing typed: the categories the product does not have, A–Z, none highlighted. */
  | Readonly<{ kind: "browse"; options: readonly CategoryOption[] }>
  | Readonly<{ kind: "invalid"; reason: "TOO_LONG" }>
  | Readonly<{ kind: "assigned" }>
  | Readonly<{ kind: "options"; options: readonly CategoryOption[]; /** The company is at its limit: a new name cannot be created. */ limit: boolean }>;

export const chipsOf = (stored: readonly Readonly<{ id: string; name: string }>[]): readonly CategoryChip[] => stored.map(({ id, name }) => ({ id, name }));

/** The ordered ids differ from the stored ones; a name to create always counts as a difference. */
export function categoriesChanged(stored: readonly Readonly<{ id: string }>[], chips: readonly CategoryChip[]): boolean {
  return chips.length !== stored.length || chips.some((chip, index) => chip.id === null || chip.id !== stored[index]!.id);
}

/** The whole ordered list when it differs from the loaded one; `undefined` (omitted) when it does not, so a stale form never restores a removed category. */
export function categoriesToSend(stored: readonly Readonly<{ id: string }>[], chips: readonly CategoryChip[]): readonly ({ id: string } | { name: string })[] | undefined {
  return categoriesChanged(stored, chips) ? chips.map((chip) => chip.id === null ? { name: chip.name } : { id: chip.id }) : undefined;
}

const byName = (a: Readonly<{ name: string }>, b: Readonly<{ name: string }>) => a.name.localeCompare(b.name, "es", { sensitivity: "base" });

/**
 * What the search offers for the typed text: the categories that contain it (ignoring case, accents and repeated spaces) that the product does not have yet,
 * A–Z, then «Crear» unless the text is the exact name of one. The name of a chip the product already has offers nothing.
 */
export function searchCategories(text: string, chips: readonly CategoryChip[], categories: readonly Readonly<{ id: string; name: string }>[]): CategorySearch {
  // NFC so a decomposed accent counts as the single character the seller sees (the server stores it that way).
  const name = cleanCategoryName(text).normalize("NFC");
  const taken = new Set(chips.flatMap((chip) => chip.id === null ? [] : [chip.id]));
  if (!name) return { kind: "browse", options: categories.filter((category) => !taken.has(category.id)).sort(byName).map((category) => ({ kind: "existing", id: category.id, name: category.name })) };
  if ([...name].length > categoryLimits.nameLength) return { kind: "invalid", reason: "TOO_LONG" };
  const key = normalizeCategoryName(name);
  if (chips.some((chip) => normalizeCategoryName(chip.name) === key)) return { kind: "assigned" };
  const matches = categories.filter((category) => !taken.has(category.id) && normalizeCategoryName(category.name).includes(key))
    .sort((a, b) => Number(normalizeCategoryName(b.name) === key) - Number(normalizeCategoryName(a.name) === key) || byName(a, b));
  const exact = categories.some((category) => normalizeCategoryName(category.name) === key);
  const options: CategoryOption[] = matches.map((category) => ({ kind: "existing", id: category.id, name: category.name }));
  const limit = !exact && categories.length + chips.filter((chip) => chip.id === null).length >= categoryLimits.perCompany;
  if (!exact && !limit) options.push({ kind: "create", name });
  return { kind: "options", options: options.length === 0 && !limit ? [] : options, limit };
}
