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

/** The message of a rejected price, stock or SKU, to show under that field of the panel. */
export type RowCells = Readonly<{ salePrice?: string; purchasePrice?: string; stock?: string; sku?: string }>;

export type FeedbackTargets = Readonly<{
  rows: Readonly<Record<string, string>>;
  /** The rows whose rejected field is the price or the stock, so each message lands on its own field. */
  cells: Readonly<Record<string, RowCells>>;
  options: Readonly<Record<string, string>>;
  values: Readonly<Record<string, string>>;
  /** Marked values that core refused to delete because a variant now has orders or stock. */
  blockedValues: ReadonlySet<string>;
  /** Rows whose chosen photo core refused because the product no longer has it: the row offers to reload. */
  photoGone: ReadonlySet<string>;
}>;

/** Places each rejected part of a save on the option, value or row the seller sees. */
export function feedbackTargets(draft: EditorDraft, issues: readonly FeedbackIssue[]): FeedbackTargets {
  const rows: Record<string, string> = {};
  const cells: Record<string, RowCells> = {};
  const options: Record<string, string> = {};
  const values: Record<string, string> = {};
  const blockedValues = new Set<string>();
  const photoGone = new Set<string>();
  const added = newRowsInRequestOrder(draft);
  const keep = (target: Record<string, string>, key: string, text: string) => { target[key] ??= text; };
  // Without options there is no table: a rejected price or SKU belongs to the form's own fields.
  const withTable = draft.options.length > 0;
  const cell = (ref: string, issue: FeedbackIssue) => {
    const key = issue.field === "salePrice" || issue.field === "purchasePrice" || issue.field === "sku" ? issue.field : issue.field === "stock" || issue.field === "initialStock" ? "stock" : null;
    if (key) cells[ref] = { ...cells[ref], [key]: cells[ref]?.[key] ?? issue.message };
  };
  for (const issue of issues) {
    if (!withTable && (issue.scope === "newVariant" || issue.scope === "variant")) continue;
    if (issue.scope === "newVariant" && issue.index !== undefined && added[issue.index]) {
      keep(rows, added[issue.index].ref, issue.message); cell(added[issue.index].ref, issue);
      if (issue.field === "photoId") photoGone.add(added[issue.index].ref);
    }
    else if (issue.scope === "variant" && issue.variantId) {
      const row = draft.rows.find((candidate) => candidate.id === issue.variantId);
      if (!row) continue;
      const marked = draft.options.flatMap((option) => option.values.filter((value) => value.marked && value.id === row.combination[option.id]));
      if (marked.length > 0 && (issue.reason === "VARIANT_HAS_ORDERS" || issue.reason === "VARIANT_HAS_STOCK")) marked.forEach((value) => blockedValues.add(value.id));
      else {
        keep(rows, row.ref, issue.message); cell(row.ref, issue);
        if (issue.field === "photoId") photoGone.add(row.ref);
      }
    } else if (issue.scope === "option" && issue.optionId) keep(options, issue.optionId, issue.message);
    else if (issue.scope === "value" && issue.valueId) keep(values, issue.valueId, issue.message);
  }
  return { rows, cells, options, values, blockedValues, photoGone };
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

// Categories: the rules of the «Categorías» card live in shared so the mobile card applies the same ones.
export { categoriesChanged, categoriesToSend, chipsOf, searchCategories } from "@shared/product-categories";
export type { CategoryChip, CategoryOption, CategorySearch } from "@shared/product-categories";

/** A saved product with the units another warehouse holds, or all of them. What was typed for the previous one goes, also a «Nueva» row's initial stock. */
export function withWarehouseStock(draft: EditorDraft, stockOf: (variantId: string) => number): EditorDraft {
  return { ...draft, rows: draft.rows.map((row) => {
    if (row.id === null) return { ...row, stock: 0 };
    const stock = stockOf(row.id);
    return { ...row, stock, original: row.original && { ...row.original, stock } };
  }) };
}

/** Whether a saved product holds a count, or a «Nueva» row's initial stock, that belongs to the warehouse shown and is not saved. */
export const hasUnsavedCounts = (draft: EditorDraft): boolean => draft.rows.some((row) => row.stock !== (row.original?.stock ?? 0));

/** The draft with no count to save: what «Todos los almacenes» sends, as a sum belongs to no warehouse. */
export const withoutCounts = (draft: EditorDraft): EditorDraft => ({ ...draft, rows: draft.rows.map((row) => ({ ...row, stock: row.original?.stock ?? 0 })) });

/** How the stock fields read while the person has several warehouses; without it they are those of a business with one. */
export type StockField = Readonly<{
  /** «Stock total» or «Stock en Miraflores», on the field and on the total of the list. */
  label: string;
  /** «Todos los almacenes»: the sum is shown and not edited. */
  readOnly: boolean;
  /** Under the field: how to change the sum, or what the variant adds up to in every warehouse. `null` for several variants at once. */
  help: (variantId: string | null) => string | undefined;
}>;
