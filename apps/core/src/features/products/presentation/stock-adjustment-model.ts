import { adjustmentRowIssue, parseAdjustmentQuantity, resultingStock, type AdjustmentQuantityIssue } from "@shared/stock-adjustment";
import { stockAdjustmentLimits, type StockApiError, type StockAdjustmentRequest, type StockVariantSearchResponse } from "@shared/contracts/stock";

/** A variant of the adjustment as the form holds it: what the search showed (stock at that moment) and what the seller typed. */
export type AdjustmentRow = Readonly<{
  variantId: string; productId: string; productName: string; optionValues: readonly string[]; hasOptions: boolean;
  stock: number; status: string; hidden: boolean;
  /** Exactly what the seller typed or stepped to. */
  quantity: string;
  /** The seller left the field or tried to save: an empty or invalid quantity is shown from then on. */
  touched: boolean;
}>;

/** Why the server refused a row, shown on it until the next attempt. */
export type RowMark = Readonly<{ kind: "short"; available: number }> | Readonly<{ kind: "missing" }> | Readonly<{ kind: "total" }>;
export type RowMarks = Readonly<Record<string, RowMark>>;

export type ProductGroup = Readonly<{ productId: string; productName: string; hasOptions: boolean; rows: readonly AdjustmentRow[] }>;
export type SearchProduct = StockVariantSearchResponse["products"][number];
export type SearchVariant = SearchProduct["variants"][number];

/** The combination of a variant, or the product's name for a product without options. */
export const rowName = (row: Pick<AdjustmentRow, "hasOptions" | "optionValues" | "productName">): string => row.hasOptions ? row.optionValues.join(" / ") : row.productName;
/** «Polo básico · M / Azul», or the name alone for a product without options. */
export const variantTitle = (variant: Pick<AdjustmentRow, "hasOptions" | "optionValues" | "productName">): string =>
  variant.hasOptions ? `${variant.productName} · ${variant.optionValues.join(" / ")}` : variant.productName;

export function rowFromSearch(product: SearchProduct, variant: SearchVariant): AdjustmentRow {
  return { variantId: variant.id, productId: product.id, productName: product.name, optionValues: variant.optionValues, hasOptions: product.hasOptions,
    stock: variant.stock, status: variant.status, hidden: product.hidden, quantity: "", touched: false };
}

export const hasRow = (rows: readonly AdjustmentRow[], variantId: string) => rows.some((row) => row.variantId === variantId);
export const atLineLimit = (rows: readonly AdjustmentRow[]) => rows.length >= stockAdjustmentLimits.lines;

export function addRow(rows: readonly AdjustmentRow[], row: AdjustmentRow): readonly AdjustmentRow[] {
  return hasRow(rows, row.variantId) || atLineLimit(rows) ? rows : [...rows, row];
}
export const removeRow = (rows: readonly AdjustmentRow[], variantId: string): readonly AdjustmentRow[] => rows.filter((row) => row.variantId !== variantId);
export const setQuantity = (rows: readonly AdjustmentRow[], variantId: string, quantity: string): readonly AdjustmentRow[] =>
  rows.map((row) => row.variantId === variantId ? { ...row, quantity } : row);
export const touchRows = (rows: readonly AdjustmentRow[], variantId?: string): readonly AdjustmentRow[] =>
  rows.map((row) => variantId === undefined || row.variantId === variantId ? { ...row, touched: true } : row);

/** The typed quantity moved by one; a typed text that is not a number counts as 0. Landing on 0 empties the field (0 is not a valid quantity). */
export function stepQuantity(typed: string, delta: 1 | -1): string {
  const parsed = parseAdjustmentQuantity(typed);
  const next = (parsed.success ? parsed.data : 0) + delta;
  return next === 0 ? "" : String(next);
}

/** Rows grouped under their product, in the order the products were first added. */
export function groupRows(rows: readonly AdjustmentRow[]): readonly ProductGroup[] {
  const groups = new Map<string, { productId: string; productName: string; hasOptions: boolean; rows: AdjustmentRow[] }>();
  for (const row of rows) {
    const group = groups.get(row.productId) ?? { productId: row.productId, productName: row.productName, hasOptions: row.hasOptions, rows: [] };
    group.rows.push(row);
    groups.set(row.productId, group);
  }
  return [...groups.values()];
}

export type RowView = Readonly<{
  /** What blocks the row, whether or not it is shown yet. */
  issue: AdjustmentQuantityIssue | null;
  /** The issue as the row shows it: a subtraction below the stock at once, the others once the field was left or a save was tried. */
  shownIssue: AdjustmentQuantityIssue | null;
  /** The stock after the adjustment, null while the quantity is not valid. */
  result: number | null;
}>;

export function rowView(row: AdjustmentRow): RowView {
  const issue = adjustmentRowIssue(row.quantity, row.stock);
  const parsed = parseAdjustmentQuantity(row.quantity);
  return { issue, shownIssue: issue === "BELOW_STOCK" || row.touched ? issue : null, result: parsed.success && issue === null ? resultingStock(row.stock, parsed.data) : null };
}

export const firstBlockedRow = (rows: readonly AdjustmentRow[]): AdjustmentRow | undefined => rows.find((row) => rowView(row).issue !== null);

/** The body of the request: only when every row can be sent. The note is trimmed and an empty one is null. */
export function buildRequest(id: string, rows: readonly AdjustmentRow[], note: string, warehouseId?: string | null): StockAdjustmentRequest | null {
  const lines: { variantId: string; quantity: number }[] = [];
  for (const row of rows) {
    const parsed = adjustmentRowIssue(row.quantity, row.stock) === null ? parseAdjustmentQuantity(row.quantity) : null;
    if (!parsed?.success) return null;
    lines.push({ variantId: row.variantId, quantity: parsed.data });
  }
  if (lines.length === 0) return null;
  const trimmed = note.trim();
  return { id, lines, note: trimmed === "" ? null : trimmed, ...(warehouseId ? { warehouseId } : {}) };
}

export type Rejection = Readonly<{
  rows: readonly AdjustmentRow[];
  marks: RowMarks;
  /** What the toast says; the texts take the variants named by `lines`. */
  summary: Readonly<{ kind: "short" | "missing" | "total"; lines: readonly AdjustmentRow[]; quantities: Readonly<Record<string, number>> }> | null;
}>;

/** Applies a known refusal (422): marks the refused rows, and shows a short row's current stock. Everything typed stays. */
export function applyRejection(rows: readonly AdjustmentRow[], error: StockApiError): Rejection {
  const marks: Record<string, RowMark> = {};
  const lines = error.lines ?? [];
  for (const line of lines) {
    if (line.reason === "INSUFFICIENT_STOCK") marks[line.variantId] = { kind: "short", available: line.available ?? 0 };
    else if (line.reason === "VARIANT_NOT_FOUND") marks[line.variantId] = { kind: "missing" };
    else if (line.reason === "INVALID_TOTAL_STOCK") marks[line.variantId] = { kind: "total" };
  }
  const updated = rows.map((row) => { const mark = marks[row.variantId]; return mark?.kind === "short" ? { ...row, stock: mark.available } : row; });
  const kind = error.code === "INSUFFICIENT_STOCK" ? "short" : error.code === "VARIANT_NOT_FOUND" ? "missing" : error.code === "INVALID_TOTAL_STOCK" ? "total" : null;
  if (kind === null) return { rows: updated, marks, summary: null };
  const marked = updated.filter((row) => marks[row.variantId] !== undefined);
  const quantities: Record<string, number> = {};
  for (const row of marked) { const parsed = parseAdjustmentQuantity(row.quantity); if (parsed.success) quantities[row.variantId] = parsed.data; }
  return { rows: updated, marks, summary: { kind, lines: marked, quantities } };
}

/** The rows with the stock of another warehouse; a variant it does not hold has 0. */
export const withWarehouseCounts = (rows: readonly AdjustmentRow[], stockOf: ReadonlyMap<string, number>): readonly AdjustmentRow[] =>
  rows.map((row) => ({ ...row, stock: stockOf.get(row.variantId) ?? 0 }));

/** Where an adjustment is in its life; «in doubt» keeps exactly what was sent. */
export type Phase =
  | Readonly<{ kind: "editing" }>
  | Readonly<{ kind: "sending"; request: StockAdjustmentRequest }>
  | Readonly<{ kind: "in_doubt"; request: StockAdjustmentRequest }>;
