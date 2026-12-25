import { log } from "@core/src/shared/infrastructure/logger";
import { afterEach, expect, test, vi } from "vitest";
import type { LoaderFunctionArgs } from "react-router";
import { loader } from "@core/app/routes/product-list";
import { productCategories } from "@core/src/features/products/product-categories";
import { productEditing, productStockLevels } from "@core/src/features/products/product-editing";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
// The person's places are not what these tests are about: the feature is off, so stock is the main warehouse's.
const person = vi.hoisted(() => ({ hasWarehouse: true }));
vi.mock("@core/src/features/branches/composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/features/branches/composition")>();
  const main = { id: "b", warehouse: { id: "w", name: "Principal" } };
  const loadWorkplaces = async () => ({ success: true, data: { enabled: false, everyBranch: true, main, branches: [main], sellsIn: [main], warehouses: person.hasWarehouse ? [main.warehouse] : [] } });
  return { ...actual, branches: { ...actual.branches, loadWorkplaces } };
});

const context = { get: () => ({ company: { id: "00000000-0000-4000-8000-000000000001", country: "PE" }, user: { id: "user-1" }, permissions: permissionsOf("admin") }) } as unknown as LoaderFunctionArgs["context"];
const args = (url: string) => ({ request: new Request(url), context }) as LoaderFunctionArgs;

afterEach(() => { vi.restoreAllMocks(); person.hasWarehouse = true; });

const emptyList = { success: true as const, data: { items: [], page: 1, pageSize: 20, total: 0 } };
const casacas = { id: "00000000-0000-4000-8000-0000000000c1", name: "Casacas", productCount: 2 };
const categoriesOk = () => vi.spyOn(productCategories, "list").mockResolvedValue({ success: true, data: [casacas] } as never);

test("filters by a known category and exposes the select options", async () => {
  categoriesOk();
  const list = vi.spyOn(productEditing, "list").mockResolvedValue(emptyList);
  expect(await loader(args(`http://localhost/es-PE/products?category=${casacas.id}&search=jean`))).toMatchObject({ categoryId: casacas.id, categories: [{ id: casacas.id, name: "Casacas" }], search: "jean" });
  expect(list).toHaveBeenCalledWith({ search: "jean", categoryId: casacas.id }, ["w"]);
});

test("an address with an unknown category redirects to the list without the category", async () => {
  categoriesOk();
  const list = vi.spyOn(productEditing, "list").mockResolvedValue(emptyList);
  const thrown = await loader(args("http://localhost/es-PE/products?category=00000000-0000-4000-8000-0000000000ff&search=jean&page=2")).catch((error) => error);
  expect(thrown).toBeInstanceOf(Response);
  expect(thrown.status).toBe(302);
  expect(thrown.headers.get("Location")).toBe("/es-PE/products?search=jean&page=2");
  expect(list).not.toHaveBeenCalled();
});

test("a failed read of the category options shows today's list load error", async () => {
  vi.spyOn(productCategories, "list").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } } as never);
  vi.spyOn(productEditing, "list").mockResolvedValue(emptyList);
  vi.spyOn(log, "error").mockImplementation(() => {});
  await expect(loader(args("http://localhost/es-PE/products"))).rejects.toMatchObject({ status: 503 });
});

test("passes URL criteria to the catalog operation", async () => {
  categoriesOk();
  const list = vi.spyOn(productEditing, "list").mockResolvedValue({ success: true, data: { items: [], page: 2, pageSize: 20, total: 0 } });
  expect(await loader(args("http://localhost/es-PE/products?search=blue&page=2"))).toMatchObject({ search: "blue", list: { page: 2 } });
  expect(list).toHaveBeenCalledWith({ search: "blue", page: 2 }, ["w"]);
  await loader(args("http://localhost/es-PE/products?page=0x10"));
  expect(list).toHaveBeenLastCalledWith({ page: NaN }, ["w"]);
  expect(await loader(args("http://localhost/pt-BR/products"))).toMatchObject({ base: "/pt-BR/products" });
});

test("keeps invalid criteria and technical failures distinct", async () => {
  categoriesOk();
  vi.spyOn(productEditing, "list").mockResolvedValueOnce({ success: false, error: { code: "VALIDATION_ERROR", issues: [{ field: "page", reason: "INVALID_RANGE", message: "Invalid page" }], message: "Invalid criteria" } })
    .mockRejectedValueOnce(new Error("secret storage detail"));
  vi.spyOn(log, "error").mockImplementation(() => {});
  await expect(loader(args("http://localhost/es-PE/products?page=0"))).rejects.toMatchObject({ status: 400 });
  await expect(loader(args("http://localhost/es-PE/products"))).rejects.toMatchObject({ status: 503 });
});

test("a stock level in the address lists variants, and without it the list is one row per product", async () => {
  categoriesOk();
  const products = vi.spyOn(productEditing, "list").mockResolvedValue(emptyList);
  const variants = vi.spyOn(productStockLevels, "list").mockResolvedValue(emptyList);
  expect(await loader(args(`http://localhost/es-PE/products?stock=low&category=${casacas.id}&search=polo&page=2`))).toMatchObject({ stock: "low", search: "polo", categoryId: casacas.id });
  expect(variants).toHaveBeenCalledWith({ level: "low", search: "polo", categoryId: casacas.id, page: 2 }, ["w"]);
  expect(products).not.toHaveBeenCalled();
  expect(await loader(args("http://localhost/es-PE/products?stock="))).toMatchObject({ stock: "" });
  expect(products).toHaveBeenCalledTimes(1);
});

test("an unknown stock level is an invalid search", async () => {
  categoriesOk();
  const products = vi.spyOn(productEditing, "list").mockResolvedValue(emptyList);
  await expect(loader(args("http://localhost/es-PE/products?stock=available"))).rejects.toMatchObject({ status: 400 });
  expect(products).not.toHaveBeenCalled();
});

test("without a warehouse a stock level is ignored, since every variant would read as sold out", async () => {
  categoriesOk();
  person.hasWarehouse = false;
  const products = vi.spyOn(productEditing, "list").mockResolvedValue(emptyList);
  const variants = vi.spyOn(productStockLevels, "list").mockResolvedValue(emptyList);
  expect(await loader(args("http://localhost/es-PE/products?stock=sold_out"))).toMatchObject({ stock: "", stockColumn: "none" });
  expect(products).toHaveBeenCalledWith({}, []);
  expect(variants).not.toHaveBeenCalled();
});
