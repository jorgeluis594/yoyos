import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Currency, Money } from "@shared/money";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { lowStockThreshold, type StockLevel, type VariantStockFilter } from "@core/src/features/products/domain/stock-level";
import { buildVocabulary, parseSearchCriteria, resolveValues, type PriceCents, type SearchCriteriaError, type SearchInput, type Spelling, type ValueRejection, type VocabularyRow } from "@core/src/features/products/domain/product-search";
import { normalizeCategoryName, type CategoryId, type CategoryName, type NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { AssistantReadError, AssistantSnapshot } from "@core/src/features/products/application/assistant-read";

export type SkuSummary = Readonly<{ kind: "single"; sku: string | null }> | Readonly<{ kind: "several" }>;
export type ActiveSummary =
  | Readonly<{ kind: "none"; sku: SkuSummary }>                       // over all variants
  | Readonly<{ kind: "some"; count: number; minSalePrice: Money; hasDifferentPrices: boolean; totalStock: number; soldOut: number; low: number;
      onlyLevel: StockLevel | null; sku: SkuSummary }>;               // onlyLevel: the level when there is exactly one active variant
export type SearchedVariant = Readonly<{ id: VariantId; values: readonly string[]; sku: string | null; salePrice: Money; stock: number; level: StockLevel }>;
export type SearchedProduct = Readonly<{
  id: ProductId; name: string; hidden: boolean; currency: Currency; variantCount: number; inactiveCount: number; active: ActiveSummary;
  categories: readonly string[];                                       // names in assignment order, the main one first
  matching: Readonly<{ variants: readonly SearchedVariant[]; total: number }> | null;  // null without variant filters; at most 10 variants
}>;
export type ProductSearchPage = Readonly<{ items: readonly SearchedProduct[]; page: number; total: number; storeHasProducts: boolean }>;
export type ProductSearchQuery = Readonly<{
  text?: string; valueSets: readonly (readonly Spelling[])[]; priceFrom?: PriceCents; priceTo?: PriceCents; stock?: VariantStockFilter;
  inCatalog?: boolean; categoryId?: CategoryId; sort: "recent" | "name"; offset: number; limit: number; lowStockThreshold: number; matchingVariantCap: number;
}>;

/** The plain input is the domain's `SearchInput` plus the category name the agent wrote, resolved here. */
export type AssistantProductSearch = SearchInput & Readonly<{ category?: string }>;
/** A page, or the store's category names (A–Z, empty when it has none) when the written category does not exist. */
export type UnknownCategory = Readonly<{ kind: "unknown_category"; categories: readonly string[] }>;
export type AssistantSearchOutcome = ProductSearchPage | UnknownCategory;
export type StoredAssistantCategory = Readonly<{ id: CategoryId; name: CategoryName; normalizedName: NormalizedCategoryName }>;
export type SearchForAssistantDependencies = Readonly<{
  snapshot: AssistantSnapshot;
  readCategories: () => Promise<Result<readonly StoredAssistantCategory[], AssistantReadError>>;
  readVocabulary: () => Promise<Result<readonly VocabularyRow[], AssistantReadError>>;
  searchPage: (query: ProductSearchQuery) => Promise<Result<ProductSearchPage, AssistantReadError>>;
}>;
export type SearchForAssistantError =
  | SearchCriteriaError
  | Readonly<{ code: "VALUE_REJECTED"; rejection: ValueRejection; message: string }>
  | AssistantReadError;

const alphabetical = new Intl.Collator("es", { sensitivity: "base" });

export const pageSize = 20;
export const matchingVariantCap = 10;

/** Pages the store's products by text, variant values, price, stock and catalog membership; the filters on variants all apply to the same active variant. */
export async function searchForAssistant(input: AssistantProductSearch, deps: SearchForAssistantDependencies): Promise<Result<AssistantSearchOutcome, SearchForAssistantError>> {
  const criteria = parseSearchCriteria(input);
  if (!criteria.success) return criteria;
  const { values, text, priceFrom, priceTo, stock, inCatalog, sort, page } = criteria.data;
  return deps.snapshot<AssistantSearchOutcome, SearchForAssistantError>(async () => {
    let categoryId: CategoryId | undefined;
    if (input.category !== undefined) {
      const rows = await deps.readCategories();
      if (!rows.success) return rows;
      const key = normalizeCategoryName(input.category);
      const found = rows.data.find((category) => category.normalizedName === key);
      if (!found) return ok({ kind: "unknown_category", categories: rows.data.map((category) => category.name).sort(alphabetical.compare) });
      categoryId = found.id;
    }
    let valueSets: readonly (readonly Spelling[])[] = [];
    if (values) {
      const rows = await deps.readVocabulary();
      if (!rows.success) return rows;
      const resolved = resolveValues(values, buildVocabulary(rows.data));
      if (!resolved.success) {
        const { message, ...rejection } = resolved.error;
        if (rejection.kind === "no_options") {
          // An empty vocabulary is also what a store without products has: that store answers an empty page, whatever the filters.
          const probe = await deps.searchPage({ valueSets: [], sort, offset: 0, limit: 1, lowStockThreshold, matchingVariantCap });
          if (!probe.success) return probe;
          if (!probe.data.storeHasProducts) return ok({ items: [], page, total: 0, storeHasProducts: false });
        }
        return err({ code: "VALUE_REJECTED", rejection, message });
      }
      valueSets = resolved.data;
    }
    const found = await deps.searchPage({
      ...text === undefined ? {} : { text }, valueSets,
      ...priceFrom === undefined ? {} : { priceFrom }, ...priceTo === undefined ? {} : { priceTo },
      ...stock === undefined ? {} : { stock }, ...inCatalog === undefined ? {} : { inCatalog }, ...categoryId === undefined ? {} : { categoryId },
      sort, offset: (page - 1) * pageSize, limit: pageSize, lowStockThreshold, matchingVariantCap,
    });
    return found.success ? ok(found.data) : found;
  });
}
