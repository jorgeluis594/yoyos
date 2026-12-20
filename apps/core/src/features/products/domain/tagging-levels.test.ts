import { describe, expect, test } from "vitest";
import { attributesToAsk, buildProductTagging, optionsAt, parseAttributeChoice, parseNodeChoice, tagSourceHash, taggingTagIds } from "@core/src/features/products/domain/tagging-levels";
import { smallTaxonomy, taxonomyIds as ids } from "@core/src/features/products/infrastructure/product-tagging/taxonomy-fixtures";
import type { ImageId } from "@core/src/features/products/domain/product";

const photos = (...values: string[]) => values as ImageId[];

describe("tagging levels", () => {
  test("offers the children of a node while its descendants exceed the option cap", () => {
    expect(optionsAt(smallTaxonomy, ids.clothing, 1)).toEqual({ flattened: false, options: [{ id: ids.clothing, label: "Ropa y accesorios" }, { id: ids.garments, label: "Prendas de vestir" }] });
    expect(optionsAt(smallTaxonomy, null, 1).options.map(({ id }) => id)).toEqual([ids.clothing, ids.home]);
  });

  test("offers every descendant flattened once they fit under the option cap", () => {
    expect(optionsAt(smallTaxonomy, ids.clothing, 10)).toEqual({ flattened: true, options: [
      { id: ids.clothing, label: "Ropa y accesorios" }, { id: ids.garments, label: "Prendas de vestir" }, { id: ids.dresses, label: "Prendas de vestir › Vestidos" }, { id: ids.sweaters, label: "Prendas de vestir › Suéteres" },
    ] });
  });

  test("rejects a node choice that was not among the offered options", () => {
    const { options } = optionsAt(smallTaxonomy, ids.clothing, 10);
    expect(parseNodeChoice(options, ids.dresses)).toBe(ids.dresses);
    expect(parseNodeChoice(options, "other")).toBe("other");
    expect(parseNodeChoice(options, ids.home)).toBeNull();
    expect(parseNodeChoice(options, "zz")).toBeNull();
  });

  test("keeps only offered attribute values and drops unknown ones", () => {
    expect(parseAttributeChoice(smallTaxonomy, ids.dresses, [
      { attributeId: ids.color, valueIds: [ids.red, "v99", ids.red] }, { attributeId: ids.length, valueIds: ["v3"] }, { attributeId: "a99", valueIds: ["v1"] },
    ])).toEqual([{ attributeId: ids.color, valueIds: [ids.red] }, { attributeId: ids.length, valueIds: ["v3"] }]);
    expect(parseAttributeChoice(smallTaxonomy, ids.sweaters, [{ attributeId: ids.length, valueIds: ["v3"] }, { attributeId: ids.color, valueIds: ["v3"] }])).toEqual([]);
  });

  test("asks only the attributes of the category with at most the allowed number of values", () => {
    expect(attributesToAsk(smallTaxonomy, ids.dresses, 2).map(({ id }) => id)).toEqual([ids.color, ids.length]);
    expect(attributesToAsk(smallTaxonomy, ids.dresses, 1)).toEqual([]);
    expect(attributesToAsk(smallTaxonomy, ids.sweaters, 2).map(({ id }) => id)).toEqual([ids.color]);
  });

  test("builds an other tagging with no category or values", () => {
    const tagging = buildProductTagging(smallTaxonomy, "other", [{ attributeId: ids.color, valueIds: [ids.red] }], { sourceHash: "h", taxonomyVersion: "test-1" });
    expect(tagging).toEqual({ kind: "other", sourceHash: "h", taxonomyVersion: "test-1" });
    expect(taggingTagIds(tagging)).toEqual([]);
  });

  test("builds a tagged category with its ancestors below the vertical and its values", () => {
    const tagging = buildProductTagging(smallTaxonomy, ids.dresses, [{ attributeId: ids.color, valueIds: [ids.red] }], { sourceHash: "h", taxonomyVersion: "test-1" });
    expect(taggingTagIds(tagging)).toEqual([
      { taxonomyId: ids.garments, kind: "category" }, { taxonomyId: ids.dresses, kind: "category" }, { taxonomyId: ids.red, kind: "value" },
    ]);
  });

  test("gives the same source hash for the same name and photo order and a different one when photos are reordered", () => {
    expect(tagSourceHash("Modelo 015", photos("a", "b"))).toBe(tagSourceHash("Modelo 015", photos("a", "b")));
    expect(tagSourceHash("Modelo 015", photos("a", "b"))).not.toBe(tagSourceHash("Modelo 015", photos("b", "a")));
    expect(tagSourceHash("Modelo 015", photos("a"))).not.toBe(tagSourceHash("Modelo 016", photos("a")));
  });
});
