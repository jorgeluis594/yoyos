import { categoryLimits, normalizeCategoryName } from "@core/src/features/products/domain/category";
import type { AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";

export type StoreCategory = Readonly<{ id: string; name: string; normalizedName: string }>;

/** The store's categories each name resolves to, in the order sent without repeats, and the names that match none. Shared by the assistant create and edit. */
export function resolveStoreCategories(names: readonly string[], store: readonly StoreCategory[]): Readonly<{ found: readonly StoreCategory[]; issues: readonly AssistantWriteIssue[] }> {
  const found: StoreCategory[] = [];
  const issues: AssistantWriteIssue[] = [];
  for (const name of names) {
    const match = store.find((category) => category.normalizedName === normalizeCategoryName(name));
    if (!match) issues.push({ reason: "UNKNOWN_CATEGORY", field: "categories", categoryName: name, storeCategories: store.map((category) => category.name) });
    else if (!found.includes(match)) found.push(match);
  }
  if (found.length > categoryLimits.perProduct) issues.push({ reason: "TOO_MANY_CATEGORIES", field: "categories", limit: categoryLimits.perProduct });
  return { found, issues };
}
