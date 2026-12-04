import { expect, test } from "vitest";
import { parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";

const id = "6f0c8f54-2f5b-4b52-9d0c-0a4f2f6f9a11";

test("parses a malformed categoria as invalid and a valid UUID as a category", () => {
  expect(parseCatalogQuery(new URLSearchParams({ categoria: id })).category).toEqual({ kind: "id", id });
  expect(parseCatalogQuery(new URLSearchParams({ categoria: "polos" })).category).toEqual({ kind: "invalid" });
  expect(parseCatalogQuery(new URLSearchParams({ categoria: "" })).category).toEqual({ kind: "invalid" });
  expect(parseCatalogQuery(new URLSearchParams({ q: "polo" })).category).toEqual({ kind: "none" });
});
