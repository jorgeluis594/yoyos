import { expect, test } from "vitest";
import { catalogAddress, parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";

const id = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11";

test("parses a malformed categoria as invalid and a valid UUID as a category", () => {
  expect(parseCatalogQuery(new URLSearchParams({ categoria: id })).category).toEqual({ kind: "id", id });
  expect(parseCatalogQuery(new URLSearchParams({ categoria: "polos" })).category).toEqual({ kind: "invalid" });
  expect(parseCatalogQuery(new URLSearchParams({ categoria: "" })).category).toEqual({ kind: "invalid" });
  expect(parseCatalogQuery(new URLSearchParams({ q: "polo" })).category).toEqual({ kind: "none" });
});

test("reads vista=todos as every product and ignores any other vista value", () => {
  expect(parseCatalogQuery(new URLSearchParams({ vista: "todos" })).all).toBe(true);
  expect(parseCatalogQuery(new URLSearchParams({ vista: "Todos" })).all).toBe(false);
  expect(parseCatalogQuery(new URLSearchParams({ vista: "" })).all).toBe(false);
  expect(parseCatalogQuery(new URLSearchParams({ vista: "otro" })).all).toBe(false);
  expect(parseCatalogQuery(new URLSearchParams({})).all).toBe(false);
});

test("writes /?vista=todos&page=2 and drops vista when a search or a category is present", () => {
  expect(catalogAddress({ q: "", categoryId: null, page: 1, all: true })).toBe("/?vista=todos");
  expect(catalogAddress({ q: "", categoryId: null, page: 2, all: true })).toBe("/?vista=todos&page=2");
  expect(catalogAddress({ q: "polo", categoryId: null, page: 1, all: true })).toBe("/?q=polo");
  expect(catalogAddress({ q: "", categoryId: "c1" as never, page: 1, all: true })).toBe("/?categoria=c1");
  expect(catalogAddress({ q: "", categoryId: null, page: 1 })).toBe("/");
});
