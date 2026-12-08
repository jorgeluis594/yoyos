import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { browseCatalog, browseStoreHome, getCatalogProduct } from "@core/src/features/catalog/application/browse-catalog";
import type { CatalogCard, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import { catalogPageSize, maxCatalogPages } from "@core/src/features/catalog/domain/catalog";

const companyId = "00000000-0000-4000-8000-000000000001" as CompanyId;
const store = { name: "Moda Lucía", currency: "PEN" as const };

const noCategories = async () => ok({ total: 0, categories: [], requested: null });
/** The listing never reads sections: a call to this one would return an empty map, and the tests below assert it is never made. */
const noSections = { listNewestPerCategory: async () => ok(new Map<CategoryId, readonly CatalogCard[]>()) };

test("each page reads only its own products, and the last allowed page offers no next one even when more products exist", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: true }));
  const deps = { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: noCategories, ...noSections };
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
  const deps = { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: noCategories, ...noSections };
  expect(await browseCatalog({ search: null, page: 1, categoryId: polos.id }, { companyId }, deps)).toEqual({ success: true, data: { kind: "unknown_category" } });
  expect(listCatalogProducts).not.toHaveBeenCalled();
});

test("browse returns the counts and the active category with the filtered page", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: false }));
  const listCatalogCategories = vi.fn(async () => ok({ total: 9, categories: [polos], requested: polos }));
  const result = await browseCatalog({ search: null, page: 1, categoryId: polos.id }, { companyId }, { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories, ...noSections });
  expect(result).toMatchObject({ data: { kind: "page", total: 9, categories: [polos], active: polos } });
  expect(listCatalogCategories).toHaveBeenCalledWith({ currency: "PEN", requestedId: polos.id });
  expect(listCatalogProducts).toHaveBeenCalledWith(expect.objectContaining({ categoryId: polos.id }));
});

test("a failed category read fails the whole page and never lists products without its filter", async () => {
  const listCatalogProducts = vi.fn(async () => ok({ items: [], hasMore: false }));
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  const result = await browseCatalog({ search: null, page: 1, categoryId: null }, { companyId },
    { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: async () => err(failure), ...noSections });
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

const category = (name: string, count: number) => ({ id: `00000000-0000-4000-8000-0000000000${name.length}${count}` as CategoryId, name, count });
const vestidos = category("Vestidos", 12);
const blusas = category("Blusas", 9);
const faldas = category("Faldas", 4);
const accesorios = category("Accesorios", 2);
const card = (name: string) => ({ id: name, name, price: { kind: "single", amount: { amount: 10, currency: "PEN" } }, soldOut: false, imageUrl: null }) as unknown as CatalogCard;
const four = (name: string) => [1, 2, 3, 4].map((n) => card(`${name} ${n}`));
const counts = (categories: readonly (typeof vestidos)[]) => async () => ok({ total: 30, categories, requested: null });

function sectionDeps(categories: readonly (typeof vestidos)[]) {
  const listCatalogProducts = vi.fn(async () => ok({ items: [card("Nuevo")], hasMore: false }));
  const listNewestPerCategory = vi.fn(async (criteria: { categoryIds: readonly CategoryId[] }) =>
    ok(new Map<CategoryId, readonly CatalogCard[]>(criteria.categoryIds.map((id) => [id, four(String(id))]))));
  return { listCatalogProducts, listNewestPerCategory,
    deps: { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: counts(categories), listNewestPerCategory } };
}

test("reads the newest cards and the sections in parallel for the store home when categories qualify", async () => {
  const started: string[] = [];
  let releaseNewest: (value: { items: CatalogCard[]; hasMore: boolean }) => void = () => {};
  const { deps, listNewestPerCategory } = sectionDeps([accesorios, faldas, vestidos, blusas]);
  const pending = browseStoreHome({ companyId }, { ...deps,
    listCatalogProducts: () => { started.push("newest"); return new Promise((resolve) => { releaseNewest = (value) => resolve(ok(value)); }); },
    listNewestPerCategory: async (criteria) => { started.push("sections"); return listNewestPerCategory(criteria); } });
  await vi.waitFor(() => expect(started).toEqual(["newest", "sections"]));
  releaseNewest({ items: [card("Nuevo")], hasMore: false });
  const result = await pending;
  expect(listNewestPerCategory).toHaveBeenCalledWith({ currency: "PEN", categoryIds: [vestidos.id, blusas.id, faldas.id], perCategory: 8 });
  expect(result).toMatchObject({ success: true, data: { kind: "home", storeName: "Moda Lucía", newest: [expect.objectContaining({ name: "Nuevo" })] } });
  expect(result.success && result.data.kind === "home" && result.data.sections.map((section) => [section.category.name, section.items.length]))
    .toEqual([["Vestidos", 4], ["Blusas", 4], ["Faldas", 4]]);
});

test("asks the first page of every product, limited to 12, for «Nuevo ingreso» and «Más productos»", async () => {
  const { deps, listCatalogProducts } = sectionDeps([vestidos, blusas]);
  await browseStoreHome({ companyId }, deps);
  expect(listCatalogProducts).toHaveBeenCalledWith({ currency: "PEN", search: null, categoryId: null, offset: 0, limit: 12 });
});

test("without qualifying categories reads no section and shows the 4 newest cards plus the next 8 as «Más productos»", async () => {
  const { deps, listNewestPerCategory } = sectionDeps([category("Blusas", 3), category("Faldas", 3)]);
  const latest = Array.from({ length: 12 }, (_, index) => card(`P${index}`));
  const result = await browseStoreHome({ companyId }, { ...deps, listCatalogProducts: async () => ok({ items: latest, hasMore: true }) });
  expect(listNewestPerCategory).not.toHaveBeenCalled();
  expect(result).toEqual({ success: true, data: { kind: "home", storeName: "Moda Lucía", newest: latest.slice(0, 4), sections: [], more: latest.slice(4) } });
});

test("with one complete section the store home shows it and no «Más productos»", async () => {
  const { deps } = sectionDeps([vestidos, category("Blusas", 3)]);
  const result = await browseStoreHome({ companyId }, { ...deps, listCatalogProducts: async () => ok({ items: Array.from({ length: 12 }, (_, index) => card(`P${index}`)), hasMore: true }) });
  expect(result).toMatchObject({ success: true, data: { kind: "home", sections: [expect.objectContaining({ category: vestidos })], more: [] } });
});

test("answers empty for the store home when the sections read fails, and drops a section that came back short", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  expect(await browseStoreHome({ companyId }, { ...deps, listNewestPerCategory: async () => err(failure) })).toEqual({ success: true, data: { kind: "empty" } });
  const short = async (criteria: { categoryIds: readonly CategoryId[] }) =>
    ok(new Map<CategoryId, readonly CatalogCard[]>(criteria.categoryIds.map((id, index) => [id, index === 0 ? four("A") : four("B").slice(0, 3)])));
  expect(await browseStoreHome({ companyId }, { ...deps, listNewestPerCategory: short })).toMatchObject({ data: { kind: "home", sections: [expect.objectContaining({ category: vestidos })] } });
});

test("answers empty for the store home when the Nuevo ingreso read fails or the store offers no product", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  const result = await browseStoreHome({ companyId }, { ...deps, listCatalogProducts: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) });
  expect(result).toEqual({ success: true, data: { kind: "empty" } });
  expect(await browseStoreHome({ companyId }, { ...deps, listCatalogProducts: async () => ok({ items: [], hasMore: false }) })).toEqual({ success: true, data: { kind: "empty" } });
});

test("fails the store home only when the store or the counts cannot be read", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  expect(await browseStoreHome({ companyId }, { ...deps, listCatalogCategories: async () => err(failure) })).toEqual({ success: false, error: failure });
  expect(await browseStoreHome({ companyId }, { ...deps, readStore: async () => ok(null) })).toMatchObject({ success: false, error: { code: "CATALOG_UNAVAILABLE" } });
});

test("never reads sections for a listing page", async () => {
  const { deps, listNewestPerCategory } = sectionDeps([vestidos, blusas, faldas]);
  const result = await browseCatalog({ search: null, page: 1, categoryId: null }, { companyId }, deps);
  expect(result).toMatchObject({ success: true, data: { kind: "page", items: [expect.anything()] } });
  expect(result.success && result.data).not.toHaveProperty("sections");
  expect(listNewestPerCategory).not.toHaveBeenCalled();
});
