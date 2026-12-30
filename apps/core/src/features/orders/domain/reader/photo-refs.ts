import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductRef } from "@core/src/features/orders/domain/reader/refs";

type Named = Readonly<{ productId: ProductId }>;

/**
 * Gives the products of each photo their `P1…` reference, in one numbering over all of them and in the order given: the same product has one
 * reference and two products never share one. A null entry is a message without a photo and stays null.
 */
export function numberPhotoProducts<Photo extends Readonly<{ products: readonly Named[] }>>(photos: readonly (Photo | null)[]):
  readonly (Omit<Photo, "products"> & { products: readonly (Photo["products"][number] & Readonly<{ ref: ProductRef }>)[] } | null)[] {
  const refs = new Map<ProductId, ProductRef>();
  const refOf = (productId: ProductId) => {
    const known = refs.get(productId);
    if (known) return known;
    const ref = `P${refs.size + 1}` as ProductRef;
    refs.set(productId, ref);
    return ref;
  };
  return photos.map((photo) => photo && { ...photo, products: photo.products.map((product) => ({ ...product, ref: refOf(product.productId) })) });
}
