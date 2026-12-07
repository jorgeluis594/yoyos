import type { CatalogCategory } from "@core/src/features/products/application/catalog-products";
import type { CatalogCard, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { PublicStoreAppearance } from "@core/src/features/store-appearance/presentation/store-appearance-schemas";

/** Store profile module: who the store is and how it looks. */
export type StoreProfile = Readonly<{ name: string; appearance: PublicStoreAppearance }>;

/** A grid card: the buyer catalog card, or a preview/sample card whose id is not a product id. */
export type StorefrontCard = Omit<CatalogCard, "id"> & Readonly<{ id: string }>;

/** Catalog listing module: one page of the catalog with its filter row. */
export type CatalogListing = Readonly<{
  items: readonly StorefrontCard[];
  hasMore: boolean;
  page: number;
  q: string;
  categories: readonly CatalogCategory[];
  total: number;
  active: CatalogCategory | null;
  categoryId: CategoryId | null;
}>;

export type HomeData = Readonly<{ store: StoreProfile; catalog: CatalogListing }>;
/** Product module is the existing `CatalogProduct`. */
export type ProductData = Readonly<{ store: StoreProfile; product: CatalogProduct }>;

/** The fields of the home loader data the page contract reads (the loader's JSON, unchanged). */
export type CatalogLoaderPage = Readonly<{ storeName: string; appearance: PublicStoreAppearance }> & CatalogListing;
/** The fields of the found-product loader data the page contract reads. */
export type FoundProductPage = Readonly<{ storeName: string; appearance: PublicStoreAppearance; product: CatalogProduct }>;

/** Pure reshape: the loader's arrays and objects are reused by reference so the category row's memos do not re-run on each keystroke. */
export function homeData({ storeName, appearance, items, hasMore, page, q, categories, total, active, categoryId }: CatalogLoaderPage): HomeData {
  return { store: { name: storeName, appearance }, catalog: { items, hasMore, page, q, categories, total, active, categoryId } };
}

export function productData({ storeName, appearance, product }: FoundProductPage): ProductData {
  return { store: { name: storeName, appearance }, product };
}
