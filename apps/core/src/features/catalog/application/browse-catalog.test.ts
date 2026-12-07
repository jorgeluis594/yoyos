import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { browseCatalog, getCatalogProduct } from "@core/src/features/catalog/application/browse-catalog";
import type { CatalogCard, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import { catalogPageSize, maxCatalogPages } from "@core/src/features/catalog/domain/catalog";

const companyId = "00000000-0000-4000-8000-000000000001" as CompanyId;
const store = { name: "Moda Lucía", currency: "PEN" as const };

const noCategories = async () => ok({ total: 0, categories: [], requested: null });
/** Callers that never show sections. */
const noSections = { listNewestPerCategory: async () => ok(new Map<CategoryId, readonly CatalogCard[]>()), wantsHomeSections: async () => false };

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
const homeInput = { search: null, page: 1, categoryId: null };

function sectionDeps(categories: readonly (typeof vestidos)[]) {
  const listCatalogProducts = vi.fn(async () => ok({ items: [card("Nuevo")], hasMore: false }));
  const listNewestPerCategory = vi.fn(async (criteria: { categoryIds: readonly CategoryId[] }) =>
    ok(new Map<CategoryId, readonly CatalogCard[]>(criteria.categoryIds.map((id) => [id, four(String(id))]))));
  const wantsHomeSections = vi.fn(async () => true);
  return { listCatalogProducts, listNewestPerCategory, wantsHomeSections,
    deps: { readStore: async () => ok(store), listCatalogProducts, listCatalogCategories: counts(categories), listNewestPerCategory, wantsHomeSections } };
}

test("reads the sections in parallel with page 1 when the caller wants them and at least 2 categories qualify", async () => {
  const started: string[] = [];
  let releasePage: (value: { items: CatalogCard[]; hasMore: boolean }) => void = () => {};
  const { deps, listNewestPerCategory } = sectionDeps([accesorios, faldas, vestidos, blusas]);
  const pending = browseCatalog(homeInput, { companyId }, { ...deps,
    listCatalogProducts: () => { started.push("page"); return new Promise((resolve) => { releasePage = (value) => resolve(ok(value)); }); },
    listNewestPerCategory: async (criteria) => { started.push("sections"); return listNewestPerCategory(criteria); } });
  await vi.waitFor(() => expect(started).toEqual(["page", "sections"]));
  releasePage({ items: [], hasMore: false });
  const result = await pending;
  expect(listNewestPerCategory).toHaveBeenCalledWith({ currency: "PEN", categoryIds: [vestidos.id, blusas.id, faldas.id], perCategory: 4 });
  expect(result).toMatchObject({ success: true, data: { kind: "page" } });
  expect(result.success && result.data.kind === "page" && result.data.sections?.map((section) => [section.category.name, section.items.length]))
    .toEqual([["Vestidos", 4], ["Blusas", 4], ["Faldas", 4]]);
});

test("never asks whether sections are wanted for a search, a category, a later page or vista=todos", async () => {
  const { deps, wantsHomeSections, listNewestPerCategory } = sectionDeps([vestidos, blusas, faldas]);
  const withCategory = { ...deps, listCatalogCategories: async () => ok({ total: 30, categories: [vestidos, blusas, faldas], requested: vestidos }) };
  const inputs = [{ ...homeInput, search: "polo" as never }, { ...homeInput, categoryId: vestidos.id }, { ...homeInput, page: 2 }, { ...homeInput, all: true }];
  for (const input of inputs) {
    const result = await browseCatalog(input, { companyId }, withCategory);
    expect(result).toMatchObject({ success: true, data: { sections: null } });
  }
  expect(wantsHomeSections).not.toHaveBeenCalled();
  expect(listNewestPerCategory).not.toHaveBeenCalled();
});

test("treats an input without all as not vista=todos", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  expect(await browseCatalog(homeInput, { companyId }, deps)).toMatchObject({ data: { sections: expect.any(Array) } });
  expect(await browseCatalog({ ...homeInput, all: false }, { companyId }, deps)).toMatchObject({ data: { sections: expect.any(Array) } });
});

test("plans no sections, and neither asks nor reads them, when fewer than 2 categories have 4 offered products", async () => {
  const { deps, wantsHomeSections, listNewestPerCategory } = sectionDeps([vestidos, category("Blusas", 3), category("Faldas", 3)]);
  expect(await browseCatalog(homeInput, { companyId }, deps)).toMatchObject({ success: true, data: { sections: null } });
  expect(wantsHomeSections).not.toHaveBeenCalled();
  expect(listNewestPerCategory).not.toHaveBeenCalled();
});

test("reads no sections when the caller does not want them", async () => {
  const { deps, listNewestPerCategory } = sectionDeps([vestidos, blusas]);
  const result = await browseCatalog(homeInput, { companyId }, { ...deps, wantsHomeSections: async () => false });
  expect(result).toMatchObject({ success: true, data: { sections: null } });
  expect(listNewestPerCategory).not.toHaveBeenCalled();
});

test("returns the page without sections when the sections read fails", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  const result = await browseCatalog(homeInput, { companyId }, { ...deps, listNewestPerCategory: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) });
  expect(result).toMatchObject({ success: true, data: { kind: "page", items: [expect.anything()], sections: null } });
});

test("fails the browse when the page read fails even if the sections were read", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  expect(await browseCatalog(homeInput, { companyId }, { ...deps, listCatalogProducts: async () => err(failure) })).toEqual({ success: false, error: failure });
});

test("returns the page without sections when the answer to whether sections are wanted rejects", async () => {
  const { deps, listNewestPerCategory } = sectionDeps([vestidos, blusas]);
  const result = await browseCatalog(homeInput, { companyId }, { ...deps, wantsHomeSections: () => Promise.reject(new Error("content read failed")) });
  expect(result).toMatchObject({ success: true, data: { kind: "page", items: [expect.anything()], sections: null } });
  expect(listNewestPerCategory).not.toHaveBeenCalled();
});

test("starts the page read before the answer to whether sections are wanted arrives", async () => {
  const { deps } = sectionDeps([vestidos, blusas]);
  const order: string[] = [];
  let answer: (wanted: boolean) => void = () => {};
  const pending = browseCatalog(homeInput, { companyId }, { ...deps,
    listCatalogProducts: async () => { order.push("page"); return ok({ items: [], hasMore: false }); },
    wantsHomeSections: () => new Promise<boolean>((resolve) => { order.push("asked"); answer = resolve; }) });
  await vi.waitFor(() => expect(order).toEqual(["page", "asked"]));
  answer(true);
  expect(await pending).toMatchObject({ success: true, data: { sections: expect.any(Array) } });
});

test("a page read that rejects while the sections answer is awaited fails the browse without an unhandled rejection", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const plannedCategories = [{ ...polos, count: 5 }, { ...polos, id: "00000000-0000-4000-8000-0000000000c2" as CategoryId, name: "Blusas", count: 5 }];
  let answer: (wanted: boolean) => void = () => undefined;
  const wantsHomeSections = () => new Promise<boolean>((resolve) => { answer = resolve; });
  const deps = { readStore: async () => ok(store), listCatalogProducts: async () => { throw new Error("page down"); },
    listCatalogCategories: async () => ok({ total: 10, categories: plannedCategories, requested: null }),
    listNewestPerCategory: async () => ok(new Map<CategoryId, readonly CatalogCard[]>()), wantsHomeSections };
  const browsing = browseCatalog({ search: null, page: 1, categoryId: null }, { companyId }, deps);
  // The page read rejects long before the caller knows whether sections are wanted.
  await new Promise((resolve) => setTimeout(resolve, 20));
  answer(false);
  await expect(browsing).rejects.toThrow("page down");
  await new Promise((resolve) => setTimeout(resolve, 0));
  process.off("unhandledRejection", unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});
