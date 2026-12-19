import { describe, expect, test } from "vitest";
import { loadTaxonomy, parseTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import { smallTaxonomy, smallTaxonomyFile, taxonomyIds } from "@core/src/features/products/infrastructure/product-tagging/taxonomy-fixtures";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

describe("parseTaxonomy", () => {
  test("builds the tree with paths, children and the attributes of each category", () => {
    const dresses = smallTaxonomy.nodes.get(taxonomyIds.dresses)!;
    expect(dresses.path).toEqual([taxonomyIds.clothing, taxonomyIds.garments, taxonomyIds.dresses]);
    expect(dresses.parent).toBe(taxonomyIds.garments);
    expect(dresses.attributes).toEqual([taxonomyIds.color, taxonomyIds.length]);
    expect(smallTaxonomy.nodes.get(taxonomyIds.garments)!.children).toEqual([taxonomyIds.dresses, taxonomyIds.sweaters]);
    expect(smallTaxonomy.nodes.get(taxonomyIds.home)!.attributes).toEqual([]);
    expect(smallTaxonomy.attributes.get(taxonomyIds.color)!.values.map(({ label }) => label)).toEqual(["Rojo", "Azul"]);
    expect(smallTaxonomy.valueAttribute.get(taxonomyIds.blue)).toBe(taxonomyIds.color);
  });

  test("rejects a file with a category before its parent, an unknown attribute set or an extra key", () => {
    expect(() => parseTaxonomy({ ...smallTaxonomyFile, categories: [["aa-1", "Prendas", 0], ["aa", "Ropa", 0]] })).toThrow(/before its parent/);
    expect(() => parseTaxonomy({ ...smallTaxonomyFile, categories: [["aa", "Ropa", 9]] })).toThrow(/unknown attribute set/);
    expect(() => parseTaxonomy({ ...smallTaxonomyFile, attributeSets: [[7]] })).toThrow(/unknown attribute/);
    expect(() => parseTaxonomy({ ...smallTaxonomyFile, extra: true })).toThrow();
  });
});

describe("the committed taxonomy", () => {
  const taxonomy = loadTaxonomy();

  test("loads once and every category points to attributes that exist", () => {
    expect(loadTaxonomy()).toBe(taxonomy);
    expect(taxonomy.nodes.size).toBeGreaterThan(40_000);
    const dangling = [...taxonomy.nodes.values()].filter((node) => node.attributes.some((attribute) => !taxonomy.attributes.has(attribute)));
    expect(dangling).toEqual([]);
  });

  test("keeps the sellable verticals and leaves out vehicles, business, software, gift cards, bundles, religious, mature and uncategorized", () => {
    const roots = [...taxonomy.nodes.keys()].filter((id) => !id.includes("-"));
    expect(roots).toEqual(expect.arrayContaining(["aa", "hb", "hg", "el", "tg"]));
    for (const excluded of ["vp", "bi", "so", "gc", "bu", "rc", "ma", "na"]) expect(roots).not.toContain(excluded);
  });

  test("names clothing, leggings and the color red in Spanish", () => {
    expect(taxonomy.nodes.get("aa" as TaxonomyId)!.label).toBe("Ropa y accesorios");
    expect(taxonomy.nodes.get("aa-1-1-1-2" as TaxonomyId)!.label).toBe("Leggings");
    expect(taxonomy.attributes.get("a1" as TaxonomyId)!.values.find(({ id }) => id === "v13")!.label).toBe("Rojo");
  });
});
