import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { browseCatalog, getCatalogProduct } from "@core/src/features/catalog/application/browse-catalog";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import { catalogPageSize, maxCatalogPages } from "@core/src/features/catalog/domain/catalog";

const companyId = "00000000-0000-4000-8000-000000000001" as CompanyId;
const store = { name: "Moda Lucía", currency: "PEN" as const };

const noCategories = async () => ok({ total: 0, categories: [], requested: null });

test("each page reads only its own products, and the last allowed page offers no next one even when more products exist", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: true }));
  const deps = { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: noCategories };
  const input = { search: null, categoryId: null };
  expect(await browseCatalog({ ...input, page: 1 }, { companyId }, deps)).toMatchObject({ data: { kind: "page", hasMore: true } });
  expect(listCatalogProducts).toHaveBeenLastCalledWith({ currency: "PEN", search: null, categoryId: null, offset: 0, limit: catalogPageSize });
  expect(await browseCatalog({ ...input, page: 3 }, { companyId }, deps)).toMatchObject({ data: { hasMore: true } });
  expect(listCatalogProducts).toHaveBeenLastCalledWith({ currency: "PEN", search: null, categoryId: null, offset: 2 * catalogPageSize, limit: catalogPageSize });
  expect(await browseCatalog({ ...input, page: maxCatalogPages }, { companyId }, deps)).toMatchObject({ data: { hasMore: false } });
});

const polos = { id: "00000000-0000-4000-8000-0000000000c1" as CategoryId, name: "Polos", count: 4 };

test("browse answers unknown_category when the requested id has no row and does not list products", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: false }));
  const deps = { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: noCategories };
  expect(await browseCatalog({ search: null, page: 1, categoryId: polos.id }, { companyId }, deps)).toEqual({ success: true, data: { kind: "unknown_category" } });
  expect(listCatalogProducts).not.toHaveBeenCalled();
});

test("browse returns the counts and the active category with the filtered page", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: false }));
  const listCatalogCategories = vi.fn(async () => ok({ total: 9, categories: [polos], requested: polos }));
  const result = await browseCatalog({ search: null, page: 1, categoryId: polos.id }, { companyId }, { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories });
  expect(result).toMatchObject({ data: { kind: "page", total: 9, categories: [polos], active: polos } });
  expect(listCatalogCategories).toHaveBeenCalledWith({ currency: "PEN", requestedId: polos.id });
  expect(listCatalogProducts).toHaveBeenCalledWith(expect.objectContaining({ categoryId: polos.id }));
});

test("a failed category read fails the whole page and never lists products without its filter", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: false }));
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  const result = await browseCatalog({ search: null, page: 1, categoryId: null }, { companyId },
    { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: async () => err(failure) });
  expect(result).toEqual({ success: false, error: failure });
  expect(listCatalogProducts).not.toHaveBeenCalled();
});

const product = { id: "00000000-0000-4000-8000-000000000002", name: "Polo básico" } as unknown as CatalogProduct;

test("a missing product inside a published catalog is unavailable with the store name", async () => {
  const productId = product.id as ProductId;
  const findCatalogProduct = vi.fn(async () => ok(null));
  expect(await getCatalogProduct(productId, { companyId }, { readStore: async () => ok(store), findCatalogProduct }))
    .toEqual({ success: true, data: { kind: "unavailable", storeName: "Moda Lucía" } });
  expect(findCatalogProduct).toHaveBeenCalledWith(productId, "PEN");
  expect(await getCatalogProduct(productId, { companyId }, { readStore: async () => ok(store), findCatalogProduct: async () => ok(product) }))
    .toEqual({ success: true, data: { kind: "found", storeName: "Moda Lucía", product } });
});

test("a malformed product id inside a published catalog is unavailable with the store name, and inside a hidden one the catalog is unavailable", async () => {
  const findCatalogProduct = vi.fn();
  expect(await getCatalogProduct(null, { companyId }, { readStore: async () => ok(null), findCatalogProduct }))
    .toMatchObject({ success: false, error: { code: "CATALOG_UNAVAILABLE" } });
  expect(await getCatalogProduct(null, { companyId }, { readStore: async () => ok(store), findCatalogProduct }))
    .toEqual({ success: true, data: { kind: "unavailable", storeName: "Moda Lucía" } });
  expect(findCatalogProduct).not.toHaveBeenCalled();
});
