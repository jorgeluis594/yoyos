import { expect, test } from "vitest";
import { catalogAddress, legacyListingAddress, parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";

const id = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11";

test("parses a malformed categoria as invalid and a valid UUID as a category", () => {
  expect(parseCatalogQuery(new URLSearchParams({ categoria: id })).category).toEqual({ kind: "id", id });
  expect(parseCatalogQuery(new URLSearchParams({ categoria: "polos" })).category).toEqual({ kind: "invalid" });
  expect(parseCatalogQuery(new URLSearchParams({ categoria: "" })).category).toEqual({ kind: "invalid" });
  expect(parseCatalogQuery(new URLSearchParams({ q: "polo" })).category).toEqual({ kind: "none" });
});

test("ignores vista=todos like any unknown parameter", () => {
  const withVista = parseCatalogQuery(new URLSearchParams({ vista: "todos" }));
  expect(withVista).toEqual(parseCatalogQuery(new URLSearchParams({})));
  expect(withVista).not.toHaveProperty("all");
});

test("writes /productos addresses with the parameters that are set and a bare /productos otherwise", () => {
  expect(catalogAddress({ q: "", categoryId: null, page: 1 })).toBe("/productos");
  expect(catalogAddress({ q: "", categoryId: null, page: 2 })).toBe("/productos?page=2");
  expect(catalogAddress({ q: "polo", categoryId: null, page: 1 })).toBe("/productos?q=polo");
  expect(catalogAddress({ q: "polo", categoryId: id as never, page: 3 })).toBe(`/productos?categoria=${id}&q=polo&page=3`);
});

test("a legacy / address keeps exactly q, categoria and page, raw and in order, and nothing else", () => {
  expect(legacyListingAddress(new URLSearchParams("q=polo&fbclid=abc"))).toBe("/productos?q=polo");
  expect(legacyListingAddress(new URLSearchParams(`page=x&categoria=polos&q=%20polo`))).toBe("/productos?page=x&categoria=polos&q=+polo");
  expect(legacyListingAddress(new URLSearchParams("vista=todos&page=2"))).toBe("/productos?page=2");
});

test("a legacy / address without listing parameters has no listing address", () => {
  expect(legacyListingAddress(new URLSearchParams(""))).toBeNull();
  expect(legacyListingAddress(new URLSearchParams("fbclid=abc&vista=todos"))).toBeNull();
});
