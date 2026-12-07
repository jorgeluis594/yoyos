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
  /** Resolves when the caller knows whether this page shows sections; `() => Promise.resolve(false)` for every other caller. */
  wantsHomeSections: () => Promise<boolean>;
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
  | (CatalogPage & Readonly<{ kind: "page"; storeName: string; categories: readonly CatalogCategory[]; total: number; active: CatalogCategory | null;
    /** Newest products per category for the bare first page of a store whose layout shows them; null everywhere else. */
    sections: readonly HomeSection[] | null }>);

/** The capability is advisory: when it fails the home shows the grid, as it does when the sections read fails. */
async function wantsSections(deps: BrowseCatalogDependencies): Promise<boolean> {
  try { return await deps.wantsHomeSections(); } catch { return false; }
}

export async function browseCatalog(input: BrowseCatalogInput, access: CatalogAccess, deps: BrowseCatalogDependencies):
  Promise<Result<BrowseCatalogResult, BrowseCatalogError>> {
  const store = await publishedStore(access.companyId, deps);
  if (!store.success) return store;
  const counted = await deps.listCatalogCategories({ currency: store.data.currency, requestedId: input.categoryId });
  if (!counted.success) return counted;
  if (input.categoryId !== null && !counted.data.requested) return ok({ kind: "unknown_category" });
  const pageStarted = () => deps.listCatalogProducts({ currency: store.data.currency, search: input.search, categoryId: input.categoryId,
    offset: (input.page - 1) * catalogPageSize, limit: catalogPageSize });
  const bare = input.search === null && input.categoryId === null && input.all !== true && input.page === 1;
  const plan = bare ? planHomeSections(counted.data.categories) : null;
  // Page 1 starts at once: a slow answer to «are sections wanted?» never delays the grid.
  const pageRead = pageStarted();
  // Observed now, so a page read that rejects while the answer is awaited is not an unhandled rejection; it is still awaited below.
  pageRead.catch(() => undefined);
  const wanted = plan !== null && await wantsSections(deps);
  const [page, newest] = plan !== null && wanted
    ? await Promise.all([pageRead, deps.listNewestPerCategory({ currency: store.data.currency, categoryIds: plan.map(({ id }) => id), perCategory: homeSectionLimits.perCategory })])
    : [await pageRead, null];
  if (!page.success) return page;
  // A failed sections read was already logged by the repository: the page still shows its grid.
  const sections = plan !== null && newest?.success ? completeHomeSections(plan, newest.data) : null;
  // The page cap stops «Siguiente» from linking past what the query accepts.
  return ok({ kind: "page", ...page.data, hasMore: page.data.hasMore && input.page < maxCatalogPages, storeName: store.data.name,
    categories: counted.data.categories, total: counted.data.total, active: counted.data.requested, sections });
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
