import { expect, test } from "vitest";
import type { TaxonomyId, TagVocabularyEntry } from "@core/src/features/products/domain/product-tags";
import { shopKinds } from "@core/src/features/orders/infrastructure/reader/stages/intent/shop-kinds";

const category = (id: string, label: string): TagVocabularyEntry => ({ id: id as TaxonomyId, kind: "category", label, attribute: null });

test("lists the categories in the order given, without the attributes nor a category another one already names in its path", () => {
  const color: TagVocabularyEntry = { id: "1-7" as TaxonomyId, kind: "value", label: "Rojo", attribute: "Color" };

  expect(shopKinds({ tagVocabulary: [category("aa", "Ropa"), color, category("aa-1", "Ropa › Polos"), category("aa-10", "Ropa › Gorras")] })).toEqual(["Ropa › Polos", "Ropa › Gorras"]);
});

test("lists at most twelve kinds, the most common ones", () => {
  const kinds = shopKinds({ tagVocabulary: Array.from({ length: 20 }, (_, index) => category(`b${index}`, `Tipo ${index}`)) });

  expect(kinds).toHaveLength(12);
  expect(kinds[0]).toBe("Tipo 0");
});

test("lists nothing for a shop without tags", () => {
  expect(shopKinds({})).toEqual([]);
  expect(shopKinds({ tagVocabulary: [] })).toEqual([]);
});
