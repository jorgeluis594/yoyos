import type { CategoryId } from "@core/src/features/products/domain/category";

export type CatalogCategoryEntry = Readonly<{ id: CategoryId; name: string; count: number }>;
export type CatalogCategoryChip = CatalogCategoryEntry & Readonly<{ label: string }>;
export type CatalogCategoryRow = Readonly<{
  visible: readonly CatalogCategoryChip[];
  /** The number of categories behind «Ver todas»; null when every category already fits in the row. */
  overflow: number | null;
}>;

const rowLimit = 7;
const visibleWhenOverflowing = 5;
const labelLength = 20;

const byCountThenName = (a: CatalogCategoryEntry, b: CatalogCategoryEntry) =>
  b.count - a.count || a.name.localeCompare(b.name, "es", { sensitivity: "base" });

/** The label shows at most 20 characters; the chip keeps the full name for its accessible name. */
function chipOf(entry: CatalogCategoryEntry): CatalogCategoryChip {
  const characters = [...entry.name];
  return { ...entry, label: characters.length > labelLength ? `${characters.slice(0, labelLength - 1).join("")}…` : entry.name };
}

export function catalogCategoryRow(categories: readonly CatalogCategoryEntry[], activeId: CategoryId | null): CatalogCategoryRow {
  const ordered = [...categories].sort(byCountThenName);
  if (ordered.length <= rowLimit) return { visible: ordered.map(chipOf), overflow: null };
  const top = ordered.slice(0, visibleWhenOverflowing);
  const active = activeId === null ? undefined : ordered.find(({ id }) => id === activeId);
  const visible = active && !top.includes(active) ? [...top.slice(0, visibleWhenOverflowing - 1), active] : top;
  return { visible: visible.map(chipOf), overflow: ordered.length };
}
