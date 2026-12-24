import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import { parseListingInput, type CriteriaIssue, type ListError } from "@core/src/features/products/application/list";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { StockLevel } from "@core/src/features/products/domain/stock-level";

/** The levels that ask for restocking. */
export type RestockLevel = Exclude<StockLevel, "available">;
export type ListVariantsByStockLevelInput = Readonly<{ level: RestockLevel; search?: string; categoryId?: CategoryId; page?: number; pageSize?: number }>;
export type VariantStockCriteria = Readonly<{ level: RestockLevel; search?: string; categoryId?: CategoryId; page: number; pageSize: number }>;
/** One active variant at a level. A seller reads this list, so it carries no purchase price. */
export type VariantStockItem = Readonly<{ id: VariantId; productId: ProductId; productName: string; hidden: boolean; values: readonly string[];
  categories: readonly string[]; sku: string | null; salePrice: Money; stock: number }>;
export type VariantStockPage = Readonly<{ items: readonly VariantStockItem[]; page: number; pageSize: number; total: number }>;
export type VariantStockCounts = Readonly<{ soldOut: number; low: number }>;
export type VariantStockRepository = Readonly<{
  list: (criteria: VariantStockCriteria) => Promise<Result<VariantStockPage, ProductReadError>>;
  count: () => Promise<Result<VariantStockCounts, ProductReadError>>;
}>;

export async function listVariantsByStockLevel(input: ListVariantsByStockLevelInput, deps: Readonly<{ repository: Pick<VariantStockRepository, "list"> }>): Promise<Result<VariantStockPage, ListError>> {
  const issues: CriteriaIssue[] = [];
  if (input.level !== "sold_out" && input.level !== "low") issues.push({ field: "stock", reason: "INVALID_TYPE", message: "Stock level must be sold_out or low" });
  if (input.categoryId !== undefined && typeof input.categoryId !== "string") issues.push({ field: "categoryId", reason: "INVALID_TYPE", message: "Category must be an id" });
  const parsed = parseListingInput(input, issues);
  if (!parsed.success) return parsed;
  const { search, page, pageSize } = parsed.data;
  return deps.repository.list({ level: input.level, ...(search ? { search } : {}), ...(input.categoryId ? { categoryId: input.categoryId } : {}), page, pageSize });
}

/** How many variants each level lists with no search and no category. */
export async function countVariantsByStockLevel(deps: Readonly<{ repository: Pick<VariantStockRepository, "count"> }>): Promise<Result<VariantStockCounts, ProductReadError>> {
  return deps.repository.count();
}
