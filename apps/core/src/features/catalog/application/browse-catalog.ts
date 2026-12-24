import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import type { Promotion } from "@shared/discounts";
import { completeHomeSections, homeSectionLimits, planHomeSections, type HomeSection } from "@core/src/features/catalog/domain/home-sections";
import { catalogPageSize, maxCatalogPages, type CatalogSearch } from "@core/src/features/catalog/domain/catalog";
import type { CatalogCategories, CatalogCategoriesInput, CatalogCategory, CatalogCriteria, CatalogPage, NewestPerCategoryCriteria } from "@core/src/features/products/application/catalog-products";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { promoteCard, promoteProduct } from "@core/src/features/catalog/domain/promoted-catalog";
import type { CatalogCard, CatalogProduct, ListedCatalogCard } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";

export type CatalogAccess = Readonly<{ companyId: CompanyId }>;
export type CatalogStore = Readonly<{ name: string; currency: Currency }>;
/** `page` is the one page shown, counted from 1, so a reload or a return from a product shows the same products. */
export type BrowseCatalogInput = Readonly<{ search: CatalogSearch | null; page: number; categoryId: CategoryId | null; all?: boolean }>;
export type BrowseCatalogError =
  | Readonly<{ code: "CATALOG_UNAVAILABLE"; message: string }>
  | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>
  | ProductReadError;
type StoreDependencies = Readonly<{
  /** Null when the catalog is hidden or the company does not exist. */
  readStore: (companyId: CompanyId) => Promise<Result<CatalogStore | null, BrowseCatalogError>>;
}>;
type PromotionDependencies = Readonly<{
  /** The promotions active today for these products, in one read. A failure is the page's: the regular price is never shown in their place. */
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, BrowseCatalogError>>;
}>;
export type BrowseCatalogDependencies = StoreDependencies & PromotionDependencies & Readonly<{
  listCatalogProducts: (criteria: CatalogCriteria) => Promise<Result<CatalogPage, BrowseCatalogError>>;
  listCatalogCategories: (input: CatalogCategoriesInput) => Promise<Result<CatalogCategories, BrowseCatalogError>>;
  listNewestPerCategory: (criteria: NewestPerCategoryCriteria) => Promise<Result<ReadonlyMap<CategoryId, readonly ListedCatalogCard[]>, BrowseCatalogError>>;
}>;
export type GetCatalogProductDependencies = StoreDependencies & PromotionDependencies & Readonly<{
  findCatalogProduct: (id: ProductId, currency: Currency) => Promise<Result<CatalogProduct | null, BrowseCatalogError>>;
}>;

/** One read for all the cards shown; returns how each one is priced. */
export async function cardPricing(cards: readonly ListedCatalogCard[], deps: PromotionDependencies):
  Promise<Result<(card: ListedCatalogCard) => CatalogCard, BrowseCatalogError>> {
  const promotions = await deps.activePromotions([...new Set(cards.map((card) => card.id))]);
  if (!promotions.success) return promotions;
  return ok((card) => promoteCard(card, promotions.data.get(card.id)?.map((promotion) => promotion.value) ?? []));
}

const catalogUnavailable = err({ code: "CATALOG_UNAVAILABLE" as const, message: "Catalog is not available" });

async function publishedStore(companyId: CompanyId, deps: StoreDependencies): Promise<Result<CatalogStore, BrowseCatalogError>> {
  const store = await deps.readStore(companyId);
  if (!store.success) return store;
  return store.data ? ok(store.data) : catalogUnavailable;
}

/** `unknown_category` means the requested id has no category in this store; the page is not listed. */
export type BrowseCatalogResult =
  | Readonly<{ kind: "unknown_category" }>
  | (Omit<CatalogPage, "items"> & Readonly<{ items: readonly CatalogCard[]; kind: "page"; storeName: string; categories: readonly CatalogCategory[]; total: number; active: CatalogCategory | null }>);

export async function browseCatalog(input: BrowseCatalogInput, access: CatalogAccess, deps: BrowseCatalogDependencies):
  Promise<Result<BrowseCatalogResult, BrowseCatalogError>> {
  const store = await publishedStore(access.companyId, deps);
  if (!store.success) return store;
  const counted = await deps.listCatalogCategories({ currency: store.data.currency, requestedId: input.categoryId });
  if (!counted.success) return counted;
  if (input.categoryId !== null && !counted.data.requested) return ok({ kind: "unknown_category" });
  const page = await deps.listCatalogProducts({ currency: store.data.currency, search: input.search, categoryId: input.categoryId,
    offset: (input.page - 1) * catalogPageSize, limit: catalogPageSize });
  if (!page.success) return page;
  const priced = await cardPricing(page.data.items, deps);
  if (!priced.success) return priced;
  // The page cap stops «Siguiente» from linking past what the query accepts.
  return ok({ kind: "page", ...page.data, items: page.data.items.map(priced.data), hasMore: page.data.hasMore && input.page < maxCatalogPages, storeName: store.data.name,
    categories: counted.data.categories, total: counted.data.total, active: counted.data.requested });
}

/** A store that offers nothing has empty `newest`, `sections` and `more`; the layout shows its empty message. */
export type StoreHomeResult = Readonly<{ storeName: string; newest: readonly CatalogCard[]; sections: readonly HomeSection[]; more: readonly CatalogCard[] }>;

/**
 * The store home: «Nuevo ingreso» (the 4 newest cards), one section per qualifying category and, when no category qualifies, «Más productos» with
 * the next 8. The newest cards and the sections are read in parallel; a failed read (already logged by the products repository) is its error.
 */
export async function browseStoreHome(access: CatalogAccess, deps: BrowseCatalogDependencies): Promise<Result<StoreHomeResult, BrowseCatalogError>> {
  const store = await publishedStore(access.companyId, deps);
  if (!store.success) return store;
  const counted = await deps.listCatalogCategories({ currency: store.data.currency, requestedId: null });
  if (!counted.success) return counted;
  const plan = planHomeSections(counted.data.categories);
  const noSections = ok(new Map<CategoryId, readonly ListedCatalogCard[]>());
  const [latest, perCategory] = await Promise.all([
    deps.listCatalogProducts({ currency: store.data.currency, search: null, categoryId: null, offset: 0, limit: homeSectionLimits.newest + homeSectionLimits.more }),
    plan.length ? deps.listNewestPerCategory({ currency: store.data.currency, categoryIds: plan.map(({ id }) => id), perCategory: homeSectionLimits.perCategory }) : noSections,
  ]);
  if (!latest.success) return latest;
  if (!perCategory.success) return perCategory;
  const priced = await cardPricing([...latest.data.items, ...[...perCategory.data.values()].flat()], deps);
  if (!priced.success) return priced;
  const sections = completeHomeSections(plan, new Map([...perCategory.data].map(([id, cards]) => [id, cards.map(priced.data)])));
  const items = latest.data.items.map(priced.data);
  return ok({ storeName: store.data.name, newest: items.slice(0, homeSectionLimits.newest), sections,
    more: sections.length ? [] : items.slice(homeSectionLimits.newest) });
}

/** The product page keeps the store it already read when the product is gone, so it can still be shown in the store's theme. */
export type CatalogProductResult =
  | Readonly<{ kind: "found"; storeName: string; product: CatalogProduct }>
  | Readonly<{ kind: "unavailable"; storeName: string }>;

/** A malformed id (`null`) is still checked against the catalog, so a hidden one reads as unavailable and not as a missing product. */
export async function getCatalogProduct(productId: ProductId | null, access: CatalogAccess, deps: GetCatalogProductDependencies):
  Promise<Result<CatalogProductResult, BrowseCatalogError>> {
  const store = await publishedStore(access.companyId, deps);
  if (!store.success) return store;
  const product = productId ? await deps.findCatalogProduct(productId, store.data.currency) : ok(null);
  if (!product.success) return product;
  if (!product.data) return ok({ kind: "unavailable", storeName: store.data.name });
  const promotions = await deps.activePromotions([product.data.id]);
  if (!promotions.success) return promotions;
  const values = promotions.data.get(product.data.id)?.map((promotion) => promotion.value) ?? [];
  return ok({ kind: "found", storeName: store.data.name, product: promoteProduct(product.data, values) });
}
