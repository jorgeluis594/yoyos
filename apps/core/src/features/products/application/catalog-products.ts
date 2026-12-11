import { ok } from "@shared/functional";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import type { ListImageDependencies } from "@core/src/features/products/application/list";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { shownValuePhotoIds, toCatalogCard, toCatalogProduct, type CatalogCard, type CatalogProduct, type StoredCatalogCard, type StoredCatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";

/** `search` is already normalized by the catalog; `currency` is the business's, other products are hidden; `categoryId` keeps the products assigned to it. */
export type CatalogCriteria = Readonly<{ currency: Currency; search: string | null; categoryId: CategoryId | null; offset: number; limit: number }>;
export type CatalogCategory = Readonly<{ id: CategoryId; name: string; count: number }>;
export type CatalogCategoriesInput = Readonly<{ currency: Currency; requestedId: CategoryId | null }>;
/** `categories` holds only those with offered products; `requested` is filled when that id exists, whatever its count. */
export type CatalogCategories = Readonly<{ total: number; categories: readonly CatalogCategory[]; requested: CatalogCategory | null }>;
/** The `perCategory` newest offered products of each requested category, as rows keyed by category in the requested order. */
export type NewestPerCategoryCriteria = Readonly<{ currency: Currency; categoryIds: readonly CategoryId[]; perCategory: number }>;
export type StoredCategoryCard = StoredCatalogCard & Readonly<{ categoryId: CategoryId }>;
export type CatalogPage = Readonly<{ items: readonly CatalogCard[]; hasMore: boolean }>;
export type CatalogProductRepository = Readonly<{
  list(criteria: CatalogCriteria): Promise<Result<Readonly<{ rows: readonly StoredCatalogCard[]; hasMore: boolean }>, ProductReadError>>;
  listNewestPerCategory(criteria: NewestPerCategoryCriteria): Promise<Result<readonly StoredCategoryCard[], ProductReadError>>;
  listCategories(input: CatalogCategoriesInput): Promise<Result<CatalogCategories, ProductReadError>>;
  find(id: ProductId, currency: Currency): Promise<Result<StoredCatalogProduct | null, ProductReadError>>;
}>;
export type CatalogProductDependencies = Readonly<{ repository: CatalogProductRepository; images: ListImageDependencies }>;

// Photos are decorative: an unavailable one shows the placeholder instead of hiding the product.
async function resolveImages(imageIds: readonly ImageId[], images: ListImageDependencies): Promise<ReadonlyMap<ImageId, string>> {
  const ids = [...new Set(imageIds)];
  const resolved = ids.length ? await images.resolve(ids) : ok({ images: [], failures: [] });
  const failures = resolved.success ? resolved.data.failures : ids.map((imageId) => ({ imageId, code: resolved.error.code, message: resolved.error.message }));
  if (failures.length) images.report(failures);
  return new Map<ImageId, string>(resolved.success ? resolved.data.images.map((image) => [image.id, image.url]) : []);
}

export async function listCatalogProducts(criteria: CatalogCriteria, deps: CatalogProductDependencies): Promise<Result<CatalogPage, ProductReadError>> {
  const listed = await deps.repository.list(criteria);
  if (!listed.success) return listed;
  const urls = await resolveImages(listed.data.rows.flatMap((row) => row.imageId ?? []), deps.images);
  return ok({ items: listed.data.rows.map((row) => toCatalogCard(row, row.imageId ? urls.get(row.imageId) ?? null : null)), hasMore: listed.data.hasMore });
}

/** One query for all the categories; images resolve in one lookup like the page's. A product in two categories appears in both. */
export async function listNewestPerCategory(criteria: NewestPerCategoryCriteria, deps: CatalogProductDependencies):
  Promise<Result<ReadonlyMap<CategoryId, readonly CatalogCard[]>, ProductReadError>> {
  if (criteria.categoryIds.length === 0) return ok(new Map());
  const listed = await deps.repository.listNewestPerCategory(criteria);
  if (!listed.success) return listed;
  const urls = await resolveImages(listed.data.flatMap((row) => row.imageId ?? []), deps.images);
  const byCategory = new Map<CategoryId, CatalogCard[]>();
  for (const row of listed.data) {
    const cards = byCategory.get(row.categoryId) ?? [];
    cards.push(toCatalogCard(row, row.imageId ? urls.get(row.imageId) ?? null : null));
    byCategory.set(row.categoryId, cards);
  }
  return ok(byCategory);
}

export function listCatalogCategories(input: CatalogCategoriesInput, deps: CatalogProductDependencies): Promise<Result<CatalogCategories, ProductReadError>> {
  return deps.repository.listCategories(input);
}

export async function findCatalogProduct(id: ProductId, currency: Currency, deps: CatalogProductDependencies): Promise<Result<CatalogProduct | null, ProductReadError>> {
  const found = await deps.repository.find(id, currency);
  if (!found.success) return found;
  if (!found.data) return ok(null);
  // One lookup for the general photos and the photos of shown values; values nobody can pick are never resolved.
  const urls = await resolveImages([...found.data.photoIds, ...shownValuePhotoIds(found.data)], deps.images);
  // A photo that does not resolve is dropped and was already reported; the rest keep the saved order.
  return ok(toCatalogProduct(found.data, found.data.photoIds.flatMap((id) => urls.get(id) ?? []), urls));
}
