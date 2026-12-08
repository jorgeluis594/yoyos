import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import { completeHomeSections, homeSectionLimits, planHomeSections, type HomeSection } from "@core/src/features/catalog/domain/home-sections";
import { catalogPageSize, maxCatalogPages, type CatalogSearch } from "@core/src/features/catalog/domain/catalog";
import type { CatalogCategories, CatalogCategoriesInput, CatalogCategory, CatalogCriteria, CatalogPage, NewestPerCategoryCriteria } from "@core/src/features/products/application/catalog-products";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { CatalogCard, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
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
export type BrowseCatalogDependencies = StoreDependencies & Readonly<{
  listCatalogProducts: (criteria: CatalogCriteria) => Promise<Result<CatalogPage, BrowseCatalogError>>;
  listCatalogCategories: (input: CatalogCategoriesInput) => Promise<Result<CatalogCategories, BrowseCatalogError>>;
  listNewestPerCategory: (criteria: NewestPerCategoryCriteria) => Promise<Result<ReadonlyMap<CategoryId, readonly CatalogCard[]>, BrowseCatalogError>>;
}>;
export type GetCatalogProductDependencies = StoreDependencies & Readonly<{
  findCatalogProduct: (id: ProductId, currency: Currency) => Promise<Result<CatalogProduct | null, BrowseCatalogError>>;
}>;

const catalogUnavailable = err({ code: "CATALOG_UNAVAILABLE" as const, message: "Catalog is not available" });

async function publishedStore(companyId: CompanyId, deps: StoreDependencies): Promise<Result<CatalogStore, BrowseCatalogError>> {
  const store = await deps.readStore(companyId);
  if (!store.success) return store;
  return store.data ? ok(store.data) : catalogUnavailable;
}

/** `unknown_category` means the requested id has no category in this store; the page is not listed. */
export type BrowseCatalogResult =
  | Readonly<{ kind: "unknown_category" }>
  | (CatalogPage & Readonly<{ kind: "page"; storeName: string; categories: readonly CatalogCategory[]; total: number; active: CatalogCategory | null }>);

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
  // The page cap stops «Siguiente» from linking past what the query accepts.
  return ok({ kind: "page", ...page.data, hasMore: page.data.hasMore && input.page < maxCatalogPages, storeName: store.data.name,
    categories: counted.data.categories, total: counted.data.total, active: counted.data.requested });
}

/** `empty` is every reason the store home has nothing to show (no offered product, a failed read); the caller answers it with a redirect to the listing. */
export type StoreHomeResult =
  | Readonly<{ kind: "home"; storeName: string; newest: readonly CatalogCard[]; sections: readonly HomeSection[]; more: readonly CatalogCard[] }>
  | Readonly<{ kind: "empty" }>;

/**
 * The store home: «Nuevo ingreso» (the 4 newest cards), one section per qualifying category and, when no category qualifies, «Más productos» with
 * the next 8. The newest cards and the sections are read in parallel; a failed read (already logged by the products repository) is `empty`.
 */
export async function browseStoreHome(access: CatalogAccess, deps: BrowseCatalogDependencies): Promise<Result<StoreHomeResult, BrowseCatalogError>> {
  const store = await publishedStore(access.companyId, deps);
  if (!store.success) return store;
  const counted = await deps.listCatalogCategories({ currency: store.data.currency, requestedId: null });
  if (!counted.success) return counted;
  const plan = planHomeSections(counted.data.categories);
  const noSections = ok(new Map<CategoryId, readonly CatalogCard[]>());
  const [latest, perCategory] = await Promise.all([
    deps.listCatalogProducts({ currency: store.data.currency, search: null, categoryId: null, offset: 0, limit: homeSectionLimits.newest + homeSectionLimits.more }),
    plan.length ? deps.listNewestPerCategory({ currency: store.data.currency, categoryIds: plan.map(({ id }) => id), perCategory: homeSectionLimits.perCategory }) : noSections,
  ]);
  if (!latest.success || !perCategory.success || latest.data.items.length === 0) return ok({ kind: "empty" });
  const sections = completeHomeSections(plan, perCategory.data);
  const { items } = latest.data;
  return ok({ kind: "home", storeName: store.data.name, newest: items.slice(0, homeSectionLimits.newest), sections,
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
  return ok(product.data ? { kind: "found", storeName: store.data.name, product: product.data } : { kind: "unavailable", storeName: store.data.name });
}
