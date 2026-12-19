import { describe, expect, test } from "vitest";
import { buildTaxonomyFile, excludedVerticals } from "./build-product-taxonomy.ts";

const gid = (kind: string, id: string | number) => `gid://shopify/Taxonomy${kind}/${id}`;
const category = (id: string, name: string, parent: string | null, attributes: number[] = []) =>
  ({ id: gid("Category", id), name, parent_id: parent && gid("Category", parent), attributes: attributes.map((attribute) => ({ id: gid("Attribute", attribute) })) });
const attribute = (id: number, name: string, values: [number, string][]) => ({ id: gid("Attribute", id), name, values: values.map(([value, label]) => ({ id: gid("Value", value), name: label })) });

const attributes = { attributes: [attribute(1, "Color", [[1, "Negro"], [13, "Rojo"]]), attribute(2, "Vacío", []), attribute(3, "Talla", [[20, "M"]])] };
const categories = { version: "2026-11", verticals: [
  { prefix: "aa", categories: [category("aa", "Ropa", null, [1, 2]), category("aa-1", "Vestidos", "aa", [1, 2, 3]), category("aa-2", "Faldas", "aa", [1, 2, 3])] },
  { prefix: "vp", categories: [category("vp", "Vehículos", null, [1])] },
] };

describe("buildTaxonomyFile", () => {
  test("keeps the sellable verticals, drops the excluded ones and lists parents before children", () => {
    const file = buildTaxonomyFile(categories, attributes, "v2026-11");
    expect(file.categories.map(([id]) => id)).toEqual(["aa", "aa-1", "aa-2"]);
    expect(file.excludedVerticals).toEqual(excludedVerticals);
    expect(file.release).toBe("v2026-11");
  });

  test("shares one attribute set between categories with the same attributes and drops attributes with no values", () => {
    const file = buildTaxonomyFile(categories, attributes, "v2026-11");
    expect(file.attributes.map(([id]) => id)).toEqual([1, 3]);
    expect(file.attributeSets).toEqual([[0], [0, 1]]);
    expect(file.categories.map(([, , set]) => set)).toEqual([0, 1, 1]);
  });

  test("fails on a parent that is not the id prefix, an unknown attribute or a category with no name", () => {
    const orphan = { ...categories, verticals: [{ prefix: "aa", categories: [category("aa", "Ropa", null), category("aa-1-1", "Vestidos", "aa")] }] };
    expect(() => buildTaxonomyFile(orphan, attributes, "v")).toThrow(/parent/);
    const dangling = { ...categories, verticals: [{ prefix: "aa", categories: [category("aa", "Ropa", null, [99])] }] };
    expect(() => buildTaxonomyFile(dangling, attributes, "v")).toThrow(/unknown attribute/);
    const unnamed = { ...categories, verticals: [{ prefix: "aa", categories: [category("aa", "", null)] }] };
    expect(() => buildTaxonomyFile(unnamed, attributes, "v")).toThrow();
  });
});
