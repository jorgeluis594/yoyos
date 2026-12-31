import { ok } from "@shared/functional";
import type { ApplyChatMessageDependencies } from "@core/src/features/orders/application/apply-chat-message";
import { findProductIdsOfVariants } from "@core/src/features/products";
import { products } from "@core/src/features/products/composition";
import { emptyPhotoSearch } from "@core/src/features/products/domain/photo-search";
import type { VariantId } from "@core/src/features/products/domain/product";

/**
 * How a test adds a given variant to an order by photo: a fixed visual match of its product, read with only that variant.
 * A product with one sellable variant is added without calling a model.
 */
export function seedingPhoto(variantId: VariantId): Pick<ApplyChatMessageDependencies, "identifyProductsInImage" | "findProductsForReading"> {
  return {
    identifyProductsInImage: async () => {
      const found = await findProductIdsOfVariants([variantId]);
      if (!found.success) return found;
      const productId = found.data.get(variantId)!;
      return ok({ kind: "found", method: "visual", productId, confidence: 0.99 as never, candidates: 1, topDistance: 0,
        search: { ...emptyPhotoSearch("found"), products: [{ productId, role: "shown", confidence: 0.99 as never, shows: [] }] } });
    },
    findProductsForReading: async (productIds) => {
      const read = await products.findProductsForReading(productIds);
      if (!read.success) return read;
      return ok(read.data.map((product) => product.variants.some((variant) => variant.variantId === variantId)
        ? { ...product, variants: product.variants.filter((variant) => variant.variantId === variantId) } : product));
    },
  };
}
