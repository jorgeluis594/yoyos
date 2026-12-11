import type { VariantSelection } from "@core/src/features/catalog/presentation/variant-selection";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";

/**
 * The gallery position the buyer's selection points to: the photo of the first variant, in the read model's saved order (no sorting here),
 * that matches every selected option and has a chosen photo. An empty selection, or no match with a photo, gives no target.
 */
export function galleryJumpTarget(product: Pick<CatalogProduct, "attributes" | "variants">, selection: VariantSelection): number | null {
  const chosen = Object.entries(selection);
  if (chosen.length === 0) return null;
  const match = product.variants.find((variant) => variant.photoIndex !== null && chosen.every(([name, value]) => variant.attributes[name] === value));
  return match?.photoIndex ?? null;
}
