import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { addedProductIds } from "@core/src/features/orders/domain/screenshot-case";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type MarkCorrectedCasesDependencies = Readonly<{
  findProductIdsOfVariants: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, PersistenceError>>;
  recordCorrectedProduct: (orderId: OrderId, productId: ProductId) => Promise<Result<null, PersistenceError>>;
}>;

/**
 * After an edit or a review wrote its lines: when it added exactly one product the order did not have, that product is the right one of the order's corrected screenshot cases
 * that have none yet. With no new line, or with several new products, no query is sent. Runs under the order lock, after the edit's verdicts are set.
 */
export async function markCorrectedCases(before: OrderAggregate, addedVariantIds: readonly VariantId[], deps: MarkCorrectedCasesDependencies): Promise<Result<null, PersistenceError>> {
  if (addedVariantIds.length === 0) return ok(null);
  const products = await deps.findProductIdsOfVariants([...before.items.map((item) => item.variantId), ...addedVariantIds]);
  if (!products.success) return products;
  const had = new Set(before.items.flatMap((item) => products.data.get(item.variantId) ?? []));
  const added = addedProductIds(had, addedVariantIds.flatMap((variantId) => products.data.get(variantId) ?? []));
  const [only, ...others] = added;
  if (!only || others.length > 0) return ok(null);
  return deps.recordCorrectedProduct(before.id, only);
}
