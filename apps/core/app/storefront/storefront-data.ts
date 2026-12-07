import type { CatalogCategory } from "@core/src/features/products/application/catalog-products";
import type { CatalogCard, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { HomeSection } from "@core/src/features/catalog/domain/home-sections";
import type { PaymentMethodName } from "@core/src/features/catalog/domain/payment-method-names";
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
  /** `vista=todos`: every product, newest first. */
  all: boolean;
}>;

export type ChatTarget = Readonly<{ phone: string; storeUrl: string }>;
/** What every themed page of a content-rendering layout shows around its content. */
export type StorefrontChrome = Readonly<{ announcement: string | null; chat: ChatTarget | null }>;
export type StorefrontContentData = StorefrontChrome & Readonly<{ hero: Readonly<{ url: string; alt: string }> | null }>;
/** The bare "/" (hero shown; sections or grid) versus a search, category, page or `vista` listing (no hero). */
export type HomeFront =
  | Readonly<{ kind: "front"; sections: Readonly<{ newest: readonly StorefrontCard[]; sections: readonly HomeSection<StorefrontCard>[] }> | null }>
  /** `sectionsHome`: a listing without search text (category, page, `vista=todos`) of a store whose home shows the sections, so «Todos» opens `/?vista=todos` and the header link is the way back. */
  | Readonly<{ kind: "listing"; sectionsHome?: boolean }>;

export type HomeData = Readonly<{ store: StoreProfile; catalog: CatalogListing; front: HomeFront; content: StorefrontContentData | null }>;
/** Product module is the existing `CatalogProduct`, with the store's content and the payment methods it offers. */
export type ProductData = Readonly<{ store: StoreProfile; product: CatalogProduct; content: StorefrontContentData | null; paymentMethods: readonly PaymentMethodName[] | null }>;

/** The fields of the home loader data the page contract reads; `front` and `content` are absent from a loader that carries neither. */
export type CatalogLoaderPage = Readonly<{ storeName: string; appearance: PublicStoreAppearance; front?: HomeFront; content?: StorefrontContentData | null }> & CatalogListing;
/** The fields of the found-product loader data the page contract reads. */
export type FoundProductPage = Readonly<{ storeName: string; appearance: PublicStoreAppearance; product: CatalogProduct;
  content?: StorefrontContentData | null; paymentMethods?: readonly PaymentMethodName[] | null }>;

/** The loader's public content (without the sections switch) plus the store's own URL become what the layouts render; the chat needs both. */
export function contentData(content: Readonly<{ announcement: string | null; hero: StorefrontContentData["hero"]; chatPhone: string | null }>, storeUrl: string): StorefrontContentData {
  return { announcement: content.announcement, hero: content.hero, chat: content.chatPhone ? { phone: content.chatPhone, storeUrl } : null };
}

/** Pure reshape: the loader's arrays and objects are reused by reference so the category row's memos do not re-run on each keystroke. */
export function homeData({ storeName, appearance, items, hasMore, page, q, categories, total, active, categoryId, all, front, content }: CatalogLoaderPage): HomeData {
  return { store: { name: storeName, appearance }, catalog: { items, hasMore, page, q, categories, total, active, categoryId, all },
    front: front ?? { kind: "listing" }, content: content ?? null };
}

export function productData({ storeName, appearance, product, content, paymentMethods }: FoundProductPage): ProductData {
  return { store: { name: storeName, appearance }, product, content: content ?? null, paymentMethods: paymentMethods ?? null };
}
