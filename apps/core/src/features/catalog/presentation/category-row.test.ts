import { expect, test } from "vitest";
import type { CategoryId } from "@core/src/features/products/domain/category";
import { catalogCategoryRow } from "@core/src/features/catalog/presentation/category-row";

const category = (name: string, count: number) => ({ id: `id-${name}` as CategoryId, name, count });
const named = (row: ReturnType<typeof catalogCategoryRow>) => row.visible.map(({ name }) => name);

test("shows every category when there are seven or fewer and the top five plus «Ver todas» above seven", () => {
  const seven = Array.from({ length: 7 }, (_, index) => category(`C${index}`, 10 - index));
  expect(catalogCategoryRow(seven, null)).toMatchObject({ overflow: null });
  expect(catalogCategoryRow(seven, null).visible).toHaveLength(7);
  const eight = [...seven, category("C7", 1)];
  const row = catalogCategoryRow(eight, null);
  expect(named(row)).toEqual(["C0", "C1", "C2", "C3", "C4"]);
  expect(row.overflow).toBe(8);
});

test("puts the active category in the fifth place when it ranks outside the top five", () => {
  const categories = Array.from({ length: 10 }, (_, index) => category(`C${index}`, 20 - index));
  expect(named(catalogCategoryRow(categories, categories[8]!.id))).toEqual(["C0", "C1", "C2", "C3", "C8"]);
  expect(named(catalogCategoryRow(categories, categories[2]!.id))).toEqual(["C0", "C1", "C2", "C3", "C4"]);
  expect(catalogCategoryRow(categories, categories[8]!.id).overflow).toBe(10);
});

test("orders by count descending and breaks ties A–Z ignoring accents", () => {
  const row = catalogCategoryRow([category("Zapatos", 3), category("Ángeles", 3), category("Bolsos", 3), category("Gorras", 9)], null);
  expect(named(row)).toEqual(["Gorras", "Ángeles", "Bolsos", "Zapatos"]);
});

test("cuts a row label at 20 characters and keeps the full name for the accessible name", () => {
  const long = "Camisetas de manga larga para niños";
  const [chip, short] = catalogCategoryRow([category(long, 5), category("Polos", 1)], null).visible;
  expect(chip).toMatchObject({ name: long, label: "Camisetas de manga …" });
  expect([...chip!.label].length).toBe(20);
  expect(short).toMatchObject({ name: "Polos", label: "Polos" });
});
