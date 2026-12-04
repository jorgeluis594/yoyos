import { categoryLimits, normalizeCategoryName, parseCategoryName } from "@core/src/features/products/domain/category";
import { orderedRows, removalOf, rowLabel, salePriceConflicts, type EditorDraft, type EditorRow, type EditorTier, type RowRemoval } from "@shared/product-variants";
import { checkVolumePrices, salePriceConflict, type VolumePriceIssue } from "@shared/volume-prices";
import type { FeedbackIssue } from "@core/src/features/products/presentation/messages";

export type RowTag = "new" | "inactive" | "removed" | "deleted";
export type RowView = Readonly<{ row: EditorRow; label: string; removal: RowRemoval | null; tag: RowTag | null }>;

/** The table rows in saved order, each with its label and the mark that explains why it is struck or new. */
export function rowViews(draft: EditorDraft): readonly RowView[] {
  return orderedRows(draft).map((row) => {
    const removal = removalOf(draft, row);
    const tag: RowTag | null = removal ? (row.id === null ? "removed" : "deleted") : row.id === null ? "new" : row.status === "inactive" ? "inactive" : null;
    return { row, label: rowLabel(draft, row), removal, tag };
  });
}

/** A stock is a whole number of at least zero, as core accepts it. */
export const isValidStock = (stock: number): boolean => Number.isSafeInteger(stock) && stock >= 0;

/** The product's stock: what its active variants add up to. A product without options reads it from its single variant.
 *  Null while one of them holds an invalid stock, so the total never shows a figure that looks true. */
export function stockTotal(draft: EditorDraft): number | null {
  const stocks = rowViews(draft).filter((view) => view.removal === null && view.row.status === "active").map((view) => view.row.stock);
  return stocks.every(isValidStock) ? stocks.reduce((sum, stock) => sum + stock, 0) : null;
}

export const hasOptions = (draft: EditorDraft): boolean => draft.options.length > 0;

/** The rows a request sends as `newVariants`, in the order the request lists them. */
export const newRowsInRequestOrder = (draft: EditorDraft): readonly EditorRow[] =>
  orderedRows(draft).filter((row) => row.id === null && removalOf(draft, row) === null);

/** The message of a rejected price or stock, to show in the cell of that field. */
export type RowCells = Readonly<{ salePrice?: string; stock?: string }>;

export type FeedbackTargets = Readonly<{
  rows: Readonly<Record<string, string>>;
  /** The rows whose rejected field is the price or the stock, so each message lands on its own field. */
  cells: Readonly<Record<string, RowCells>>;
  options: Readonly<Record<string, string>>;
  values: Readonly<Record<string, string>>;
  /** Marked values that core refused to delete because a variant now has orders or stock. */
  blockedValues: ReadonlySet<string>;
}>;

/** Places each rejected part of a save on the option, value or row the seller sees. */
export function feedbackTargets(draft: EditorDraft, issues: readonly FeedbackIssue[]): FeedbackTargets {
  const rows: Record<string, string> = {};
  const cells: Record<string, RowCells> = {};
  const options: Record<string, string> = {};
  const values: Record<string, string> = {};
  const blockedValues = new Set<string>();
  const added = newRowsInRequestOrder(draft);
  const keep = (target: Record<string, string>, key: string, text: string) => { target[key] ??= text; };
  // Without options there is no table: a rejected price or SKU belongs to the form's own fields.
  const withTable = draft.options.length > 0;
  const cell = (ref: string, issue: FeedbackIssue) => {
    const key = issue.field === "salePrice" ? "salePrice" : issue.field === "stock" || issue.field === "initialStock" ? "stock" : null;
    if (key) cells[ref] = { ...cells[ref], [key]: cells[ref]?.[key] ?? issue.message };
  };
  for (const issue of issues) {
    if (!withTable && (issue.scope === "newVariant" || issue.scope === "variant")) continue;
    if (issue.scope === "newVariant" && issue.index !== undefined && added[issue.index]) { keep(rows, added[issue.index].ref, issue.message); cell(added[issue.index].ref, issue); }
    else if (issue.scope === "variant" && issue.variantId) {
      const row = draft.rows.find((candidate) => candidate.id === issue.variantId);
      if (!row) continue;
      const marked = draft.options.flatMap((option) => option.values.filter((value) => value.marked && value.id === row.combination[option.id]));
      if (marked.length > 0 && (issue.reason === "VARIANT_HAS_ORDERS" || issue.reason === "VARIANT_HAS_STOCK")) marked.forEach((value) => blockedValues.add(value.id));
      else { keep(rows, row.ref, issue.message); cell(row.ref, issue); }
    } else if (issue.scope === "option" && issue.optionId) keep(options, issue.optionId, issue.message);
    else if (issue.scope === "value" && issue.valueId) keep(values, issue.valueId, issue.message);
  }
  return { rows, cells, options, values, blockedValues };
}

/** Whatever the seller can lose by leaving: compared with the snapshot taken when the form opened. */
export const draftSnapshot = (parts: readonly unknown[]): string => JSON.stringify(parts);

// Volume prices: the panel types rows as text; they become tiers of the draft only when they pass the shared check.

/** One panel row as the seller typed it. */
export type TierRow = Readonly<{ minQuantity: string; unitPrice: string }>;
export const emptyTierRow: TierRow = { minQuantity: "", unitPrice: "" };

/** The rows a panel opens with: the saved tiers sorted by minimum, or one empty row. */
export const tierRowsOf = (tiers: readonly EditorTier[]): readonly TierRow[] =>
  tiers.length === 0 ? [emptyTierRow] : [...tiers].sort((a, b) => a.minQuantity - b.minQuantity).map((tier) => ({ minQuantity: String(tier.minQuantity), unitPrice: String(tier.unitPrice) }));

const numberOf = (text: string): number | null => text.trim() === "" ? null : Number(text);

/** The sale price as the form shows it: a positive amount, or null while it is empty or invalid. */
export function salePriceOf(text: string): number | null {
  const value = numberOf(text);
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}

export type TierCheck = Readonly<{ issues: readonly VolumePriceIssue[]; tiers: readonly EditorTier[] | null }>;

/** Runs the shared check on typed rows; `tiers` (sorted by minimum, empty rows left out) only when nothing is wrong. */
export function checkTierRows(rows: readonly TierRow[], salePrice: number | null): TierCheck {
  const parsed = rows.map((row) => ({ minQuantity: numberOf(row.minQuantity), unitPrice: numberOf(row.unitPrice) }));
  const issues = checkVolumePrices(parsed, salePrice);
  if (issues.length > 0) return { issues, tiers: null };
  const tiers = parsed.flatMap((row) => row.minQuantity !== null && row.unitPrice !== null ? [{ minQuantity: row.minQuantity, unitPrice: row.unitPrice }] : [])
    .sort((a, b) => a.minQuantity - b.minQuantity);
  return { issues, tiers };
}

/** The tier a sale price is not above, with the names the texts use. */
export type TierConflict = Readonly<{ minQuantity: number; minimum: number }>;
export function tierConflict(salePrice: number, tiers: readonly EditorTier[]): TierConflict | null {
  const tier = salePriceConflict(salePrice, tiers);
  return tier === null ? null : { minQuantity: tier.minQuantity, minimum: tier.unitPrice };
}

/** How many tiers the link asks the seller to review: those a typed sale price does not stay above. */
export const tiersAtOrAbove = (salePrice: number, tiers: readonly EditorTier[]): number => tiers.filter((tier) => salePrice <= tier.unitPrice).length;

/** The table rows whose pending sale price is not above their first tier, by row ref, with the tier they were checked against.
 *  A price that is not positive (a cleared cell becomes 0) is core's invalid-price check, not a tier conflict. */
export function tableConflicts(draft: EditorDraft): Readonly<Record<string, TierConflict>> {
  const found: Record<string, TierConflict> = {};
  for (const row of salePriceConflicts(draft)) {
    if (row.salePrice <= 0) continue;
    const conflict = tierConflict(row.salePrice, row.volumePrices);
    if (conflict) found[row.ref] = conflict;
  }
  return found;
}

// Categories: the chips of the «Categorías» card, the search and what a save sends.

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

/**
 * What the search offers for the typed text: the categories that contain it (ignoring case, accents and repeated spaces) that the product does not have yet,
 * A–Z, then «Crear» unless the text is the exact name of one. The name of a chip the product already has offers nothing.
 */
const byName = (a: Readonly<{ name: string }>, b: Readonly<{ name: string }>) => a.name.localeCompare(b.name, "es", { sensitivity: "base" });

export function searchCategories(text: string, chips: readonly CategoryChip[], categories: readonly Readonly<{ id: string; name: string }>[]): CategorySearch {
  const name = parseCategoryName(text);
  if (!name.success) {
    if (name.error.reason === "TOO_LONG") return { kind: "invalid", reason: "TOO_LONG" };
    const taken = new Set(chips.flatMap((chip) => chip.id === null ? [] : [chip.id]));
    return { kind: "browse", options: categories.filter((category) => !taken.has(category.id)).sort(byName).map((category) => ({ kind: "existing", id: category.id, name: category.name })) };
  }
  const key = normalizeCategoryName(name.data);
  if (chips.some((chip) => normalizeCategoryName(chip.name) === key)) return { kind: "assigned" };
  const taken = new Set(chips.flatMap((chip) => chip.id === null ? [] : [chip.id]));
  const matches = categories.filter((category) => !taken.has(category.id) && normalizeCategoryName(category.name).includes(key))
    .sort((a, b) => Number(normalizeCategoryName(b.name) === key) - Number(normalizeCategoryName(a.name) === key) || byName(a, b));
  const exact = categories.some((category) => normalizeCategoryName(category.name) === key);
  const options: CategoryOption[] = matches.map((category) => ({ kind: "existing", id: category.id, name: category.name }));
  const limit = !exact && categories.length + chips.filter((chip) => chip.id === null).length >= categoryLimits.perCompany;
  if (!exact && !limit) options.push({ kind: "create", name: name.data });
  return { kind: "options", options: options.length === 0 && !limit ? [] : options, limit };
}
