import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { VariantSelection } from "@core/src/features/catalog/presentation/variant-selection";

/** `value` is the option value the photo belongs to, null for a general photo; it feeds the thumbnail's accessible name. */
export type GalleryPhoto = Readonly<{ url: string; value: string | null }>;
/** `featuredKey` identifies the featured value (`option` + NUL + `value`); the gallery jumps to the first photo when it changes. */
export type CatalogGallery = Readonly<{ featuredKey: string | null; photos: readonly GalleryPhoto[] }>;

const keyOf = (option: string, value: string) => `${option}\u0000${value}`;

/** The gallery order: the featured value's photos first (the first option, in saved order, whose selected value has photos), then general photos, then the rest. */
export function catalogGalleryPhotos(product: Pick<CatalogProduct, "attributes" | "photoUrls" | "valuePhotos">, selection: VariantSelection): CatalogGallery {
  const general: GalleryPhoto[] = product.photoUrls.map((url) => ({ url, value: null }));
  const entry = (item: CatalogProduct["valuePhotos"][number]) => item.photoUrls.map((url): GalleryPhoto => ({ url, value: item.value }));
  const featured = product.attributes.flatMap(({ name }) => {
    const selected = selection[name];
    const found = selected === undefined ? undefined : product.valuePhotos.find((item) => item.option === name && item.value === selected);
    return found ? [found] : [];
  })[0];
  if (!featured) return { featuredKey: null, photos: [...general, ...product.valuePhotos.flatMap(entry)] };
  return { featuredKey: keyOf(featured.option, featured.value),
    photos: [...entry(featured), ...general, ...product.valuePhotos.filter((item) => item !== featured).flatMap(entry)] };
}
