import { expect, test } from "vitest";
import { toCatalogCard, toCatalogProduct, type StoredCatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

const option = (name: string, ...values: string[]) => ({ name, values: values.map((value) => ({ name: value, photoIds: [] as ImageId[] })) });

const product = (variants: StoredCatalogProduct["variants"], options: StoredCatalogProduct["options"] = []): StoredCatalogProduct =>
  ({ id: "p1" as ProductId, name: "Polo básico", description: null, photoIds: [], currency: "PEN", options, variants, categories: [] });
const variant = (id: string, attributes: Record<string, string>, salePrice: number, stock: number, volumePrices: StoredCatalogProduct["variants"][number]["volumePrices"] = []) =>
  ({ id: id as VariantId, attributes, salePrice, stock, volumePrices });

test("shows «Desde» price when variants of a product have different prices", () => {
  const polo = toCatalogProduct(product([variant("m", { Talla: "M", Color: "Negro" }, 45, 3), variant("l", { Talla: "L", Color: "Negro" }, 49, 0)],
    [option("Talla", "M", "L"), option("Color", "Negro")]), []);
  expect(polo.price).toEqual({ kind: "from", amount: { amount: 45, currency: "PEN" } });
  expect(polo.soldOut).toBe(false);
  expect(polo.attributes).toEqual([{ name: "Talla", values: ["M", "L"] }, { name: "Color", values: ["Negro"] }]);
  expect(polo.variants.map(({ maxQuantity }) => maxQuantity)).toEqual([3, 0]);

  const single = toCatalogProduct(product([variant("a", {}, 30, 500), variant("b", {}, 30, 0)]), ["https://img/a.png"]);
  expect(single.price).toEqual({ kind: "single", amount: { amount: 30, currency: "PEN" } });
  expect(single.variants[0].maxQuantity).toBe(99);
  expect(toCatalogProduct(product([variant("x", {}, 10, 0)]), []).soldOut).toBe(true);
});

test("each variant carries its volume price tiers in the product currency, none when it has no tiers", () => {
  const paleta = toCatalogProduct(product([variant("u", {}, 6, 50, [{ minQuantity: 6, unitPrice: 5.5 }, { minQuantity: 12, unitPrice: 5 }]), variant("c", {}, 120, 5)]), []);
  expect(paleta.variants[0].volumePrices).toEqual([{ minQuantity: 6, unitPrice: { amount: 5.5, currency: "PEN" } }, { minQuantity: 12, unitPrice: { amount: 5, currency: "PEN" } }]);
  expect(paleta.variants[1].volumePrices).toEqual([]);
});

test("catalog selectors follow saved order and hide values without active variants", () => {
  // Color is saved before Talla; Azul, M and XL are used by no active variant.
  const polo = toCatalogProduct(product([variant("sn", { Color: "Negro", Talla: "S" }, 45, 3), variant("ln", { Color: "Negro", Talla: "L" }, 45, 1)],
    [option("Color", "Negro", "Azul"), option("Talla", "S", "M", "L", "XL")]), []);
  expect(polo.attributes).toEqual([{ name: "Color", values: ["Negro"] }, { name: "Talla", values: ["S", "L"] }]);
  const noOptionValues = toCatalogProduct(product([variant("a", {}, 30, 2)], [option("Color", "Negro")]), []);
  expect(noOptionValues.attributes).toEqual([]);
});

test("a card is single priced when the active variants share a price and from otherwise", () => {
  const card = { id: "p1" as ProductId, name: "Polo", imageId: null, currency: "PEN" as const, minPrice: 45, maxPrice: 45, soldOut: false };
  expect(toCatalogCard(card, null).price).toEqual({ kind: "single", amount: { amount: 45, currency: "PEN" } });
  expect(toCatalogCard({ ...card, maxPrice: 49, soldOut: true }, "https://img/a.png")).toMatchObject({ price: { kind: "from" }, soldOut: true, imageUrl: "https://img/a.png" });
});

test("the catalog product keeps every category in assignment order", () => {
  const categories = [{ id: "c2" as CategoryId, name: "Liquidación" }, { id: "c1" as CategoryId, name: "Polos" }];
  const polo = toCatalogProduct({ ...product([variant("a", {}, 30, 2)]), categories }, []);
  expect(polo.categories).toEqual(categories);
});

const urlOf = (id: string) => `https://img.test/${id}.jpg`;
const resolved = (...ids: string[]) => new Map(ids.map((id) => [id as ImageId, urlOf(id)]));
const colorOption = (...values: Readonly<{ name: string; photoIds: string[] }>[]) =>
  ({ name: "Color", values: values.map((value) => ({ name: value.name, photoIds: value.photoIds as ImageId[] })) });

test("lists value photos only for values with an active variant", () => {
  // Verde has photos but no active variant, so it is not shown and its photos stay out.
  const polo = toCatalogProduct(product([variant("r", { Color: "Rojo" }, 30, 2), variant("a", { Color: "Azul" }, 30, 2)],
    [colorOption({ name: "Rojo", photoIds: ["r1", "r2"] }, { name: "Verde", photoIds: ["g1"] }, { name: "Azul", photoIds: [] })]), [], resolved("r1", "r2", "g1"));
  expect(polo.valuePhotos).toEqual([{ option: "Color", value: "Rojo", photoUrls: [urlOf("r1"), urlOf("r2")] }]);
});

test("keeps photoUrls as the general photos when values have photos", () => {
  const polo = toCatalogProduct(product([variant("r", { Color: "Rojo" }, 30, 2)], [colorOption({ name: "Rojo", photoIds: ["r1"] })]), ["https://img.test/g1.jpg"], resolved("r1"));
  expect(polo.photoUrls).toEqual(["https://img.test/g1.jpg"]);
  expect(polo.valuePhotos).toHaveLength(1);
});

test("leaves out a value whose photos all failed to resolve and keeps the order of the ones that did", () => {
  const polo = toCatalogProduct(product([variant("r", { Color: "Rojo" }, 30, 2), variant("a", { Color: "Azul" }, 30, 2)],
    [colorOption({ name: "Rojo", photoIds: ["r1", "r2"] }, { name: "Azul", photoIds: ["a1"] })]), [], resolved("r2"));
  expect(polo.valuePhotos).toEqual([{ option: "Color", value: "Rojo", photoUrls: [urlOf("r2")] }]);
});
