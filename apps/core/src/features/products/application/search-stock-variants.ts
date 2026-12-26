import type { Result } from "@shared/result";
import type { ProductAccess } from "@core/src/features/products/application/repository";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

export type StockSearchVariant = Readonly<{ id: VariantId; optionValues: readonly string[]; sku: string | null; stock: number; status: string }>;
export type StockSearchProduct = Readonly<{ id: ProductId; name: string; hidden: boolean; hasOptions: boolean; variants: readonly StockSearchVariant[] }>;
export type SearchStockVariantsError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type SearchStockVariantsDependencies = Readonly<{
  /** Most products one search returns; the composition reads it from the shared contract. */
  productLimit: number;
  /** Products whose name or a variant's SKU matches, any status, by name, at most `limit`, each with every variant in saved order and its stock in the warehouses the caller reads. */
  searchVariantsWithStock: (search: string, limit: number) => Promise<Result<readonly StockSearchProduct[], SearchStockVariantsError>>;
}>;

export function searchStockVariants(input: Readonly<{ search: string }>, _access: ProductAccess, deps: SearchStockVariantsDependencies) {
  return deps.searchVariantsWithStock(input.search, deps.productLimit);
}
