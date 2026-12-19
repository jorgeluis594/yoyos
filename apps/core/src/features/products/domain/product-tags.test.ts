import { describe, expect, test } from "vitest";
import { categoryPathLabel, parseTaxonomyId, tagKindOf, tagLabel, type TaxonomyId } from "@core/src/features/products/domain/product-tags";
import { smallTaxonomy, taxonomyIds } from "@core/src/features/products/infrastructure/product-tagging/taxonomy-fixtures";

describe("taxonomy ids", () => {
  test("accepts a category, an attribute and a value of the loaded taxonomy and rejects any other string", () => {
    for (const id of [taxonomyIds.dresses, taxonomyIds.color, taxonomyIds.red]) expect(parseTaxonomyId(smallTaxonomy, id)).toBe(id);
    for (const raw of ["", "aa-9", "v99", "Vestidos", "a1 "]) expect(parseTaxonomyId(smallTaxonomy, raw)).toBeNull();
  });

  test("tells a category from a value and does not treat an attribute as a tag", () => {
    expect(tagKindOf(smallTaxonomy, taxonomyIds.sweaters)).toBe("category");
    expect(tagKindOf(smallTaxonomy, taxonomyIds.red)).toBe("value");
    expect(tagKindOf(smallTaxonomy, taxonomyIds.color)).toBeNull();
    expect(tagKindOf(smallTaxonomy, "zz" as TaxonomyId)).toBeNull();
  });
});

describe("tag labels", () => {
  test("labels a category with the names below its vertical and a vertical with its own name", () => {
    expect(categoryPathLabel(smallTaxonomy, taxonomyIds.dresses)).toBe("Prendas de vestir › Vestidos");
    expect(categoryPathLabel(smallTaxonomy, taxonomyIds.garments)).toBe("Prendas de vestir");
    expect(categoryPathLabel(smallTaxonomy, taxonomyIds.clothing)).toBe("Ropa y accesorios");
    expect(categoryPathLabel(smallTaxonomy, taxonomyIds.red)).toBeNull();
  });

  test("labels a value with its attribute and gives no label to an attribute or an unknown id", () => {
    expect(tagLabel(smallTaxonomy, taxonomyIds.red)).toBe("Color: Rojo");
    expect(tagLabel(smallTaxonomy, taxonomyIds.sweaters)).toBe("Prendas de vestir › Suéteres");
    expect(tagLabel(smallTaxonomy, taxonomyIds.color)).toBeNull();
    expect(tagLabel(smallTaxonomy, "v99" as TaxonomyId)).toBeNull();
  });
});
