import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { Promotion } from "@shared/discounts";
import type { VariantPricing } from "@shared/volume-prices";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

type PromotionsReader<E extends AppError> = (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, E>>;

/** The products of a sale search, each with its regular prices and its active promotions, read in one query for all of them. */
export async function readSaleCatalog<P extends Readonly<{ id: string }>, E extends AppError, D extends AppError>(search: () => Promise<Result<readonly P[], E>>,
  deps: Readonly<{ activePromotions: PromotionsReader<D> }>): Promise<Result<readonly (P & Readonly<{ promotions: readonly Promotion[] }>)[], E | D>> {
  const found = await search();
  if (!found.success) return found;
  const promotions = await deps.activePromotions(found.data.map((product) => product.id as ProductId));
  if (!promotions.success) return err(promotions.error);
  return ok(found.data.map((product) => ({ ...product, promotions: promotions.data.get(product.id as ProductId) ?? [] })));
}

export type SaleVariantPrices = VariantPricing & Readonly<{ variantId: VariantId; promotions: readonly Promotion[] }>;

/** Regular pricing of these variants with the active promotions of their products. */
export async function readSaleVariantPrices<E extends AppError, D extends AppError>(ids: readonly VariantId[], deps: Readonly<{
  findVariantPricing: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, VariantPricing>, E>>;
  findProductIdsOfVariants: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, E>>;
  activePromotions: PromotionsReader<D>;
}>): Promise<Result<readonly SaleVariantPrices[], E | D>> {
  const pricing = await deps.findVariantPricing(ids);
  if (!pricing.success) return pricing;
  const products = await deps.findProductIdsOfVariants(ids);
  if (!products.success) return products;
  const promotions = await deps.activePromotions([...new Set(products.data.values())]);
  if (!promotions.success) return err(promotions.error);
  return ok([...pricing.data].map(([variantId, price]) => {
    const productId = products.data.get(variantId);
    return { ...price, variantId, promotions: (productId && promotions.data.get(productId)) || [] };
  }));
}
