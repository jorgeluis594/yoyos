import { expect, test } from "vitest";
import type { CatalogCard } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import { completeHomeSections, planHomeSections, type RankedCategory } from "@core/src/features/catalog/domain/home-sections";

const category = (name: string, count: number): RankedCategory => ({ id: `id-${name}` as CategoryId, name, count });
const cards = (category: RankedCategory, size: number): CatalogCard[] =>
  Array.from({ length: size }, (_, index) => ({ id: `${category.name}-${index}`, name: `${category.name} ${index}`, price: { kind: "single", amount: { amount: 10, currency: "PEN" } }, soldOut: false, imageUrl: null }) as unknown as CatalogCard);

const vestidos = category("Vestidos", 12);
const blusas = category("Blusas", 9);
const faldas = category("Faldas", 4);
const accesorios = category("Accesorios", 2);

test("plans Vestidos, Blusas and Faldas and leaves out Accesorios with 2 offered products", () => {
  expect(planHomeSections([accesorios, faldas, vestidos, blusas])).toEqual([vestidos, blusas, faldas]);
});

test("plans one section when only one category has 4 or more offered products, and none when no category does", () => {
  expect(planHomeSections([vestidos, category("Blusas", 3), accesorios])).toEqual([vestidos]);
  expect(planHomeSections([category("Blusas", 3), accesorios])).toEqual([]);
});

test("orders sections by offered count and breaks ties A–Z ignoring accents", () => {
  const plan = planHomeSections([category("Zapatos", 5), category("Éxitos", 5), category("Abrigos", 5), category("Bolsos", 8)]);
  expect(plan?.map(({ name }) => name)).toEqual(["Bolsos", "Abrigos", "Éxitos", "Zapatos"]);
});

test("plans at most 8 categories", () => {
  const many = Array.from({ length: 12 }, (_, index) => category(`Categoría ${String.fromCharCode(65 + index)}`, 20 - index));
  expect(planHomeSections(many)).toHaveLength(8);
});

test("drops a section that came back with fewer than 4 cards", () => {
  const plan = [vestidos, blusas, faldas];
  const full = completeHomeSections(plan, new Map([[vestidos.id, cards(vestidos, 4)], [blusas.id, cards(blusas, 4)], [faldas.id, cards(faldas, 3)]]));
  expect(full?.map((section) => section.category.name)).toEqual(["Vestidos", "Blusas"]);
  expect(full?.[0]?.items).toHaveLength(4);
  expect(completeHomeSections(plan, new Map([[vestidos.id, cards(vestidos, 4)], [blusas.id, cards(blusas, 2)]])).map((section) => section.category.name)).toEqual(["Vestidos"]);
});

test("keeps up to 8 cards per section for the carousel", () => {
  const sections = completeHomeSections([vestidos, blusas], new Map([[vestidos.id, cards(vestidos, 10)], [blusas.id, cards(blusas, 6)]]));
  expect(sections?.map((section) => section.items.length)).toEqual([8, 6]);
});
