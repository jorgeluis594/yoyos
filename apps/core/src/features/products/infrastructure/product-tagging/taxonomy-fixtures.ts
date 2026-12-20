import { parseTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

/** A small Spanish taxonomy shaped like the committed file: a vertical, two levels below it, one attribute with two values. */
export const smallTaxonomyFile = {
  version: "test-1",
  release: "vtest",
  excludedVerticals: [],
  attributes: [[1, "Color", [[1, "Rojo"], [2, "Azul"]]], [2, "Largo", [[3, "Corto"], [4, "Largo"]]]],
  attributeSets: [[], [0], [0, 1]],
  categories: [["aa", "Ropa y accesorios", 0], ["bb", "Hogar", 0], ["aa-1", "Prendas de vestir", 1], ["aa-1-1", "Vestidos", 2], ["aa-1-2", "Suéteres", 1]],
};

export const smallTaxonomy = parseTaxonomy(smallTaxonomyFile);

export const taxonomyIds = {
  clothing: "aa" as TaxonomyId, garments: "aa-1" as TaxonomyId, dresses: "aa-1-1" as TaxonomyId, sweaters: "aa-1-2" as TaxonomyId, home: "bb" as TaxonomyId,
  color: "a1" as TaxonomyId, red: "v1" as TaxonomyId, blue: "v2" as TaxonomyId, length: "a2" as TaxonomyId,
};
