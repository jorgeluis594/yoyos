import { describe, expect, test } from "vitest";
import { committedCatalog } from "@core/evals/fixtures/catalog";
import { committedCatalogTags, tagIdsOf } from "@core/evals/fixtures/catalog-tags";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

describe("the tagged fixture catalog", () => {
  test("tags only products of the committed catalog, with ids the taxonomy knows", () => {
    const taxonomy = loadTaxonomy();
    const keys = new Set(committedCatalog.products.map(({ key }) => key));

    for (const [key, tags] of Object.entries(committedCatalogTags)) {
      expect(keys.has(key), key).toBe(true);
      for (const { id, kind } of tagIdsOf(tags)) {
        expect(kind === "category" ? taxonomy.nodes.has(id as TaxonomyId) : taxonomy.valueAttribute.has(id as TaxonomyId), `${key} ${id}`).toBe(true);
      }
    }
  });

  test("stores a category with its ancestors below the vertical", () => {
    expect(tagIdsOf({ category: "aa-1-13-12", values: ["v1"] })).toEqual([
      { id: "aa-1", kind: "category" }, { id: "aa-1-13", kind: "category" }, { id: "aa-1-13-12", kind: "category" }, { id: "v1", kind: "value" },
    ]);
  });
});
