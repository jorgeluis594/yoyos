import { expect, test } from "vitest";
import { promoteCard, promoteProduct, toCatalogCard, toCatalogProduct, type StoredCatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

const product = (variants: StoredCatalogProduct["variants"], options: StoredCatalogProduct["options"] = []): StoredCatalogProduct =>
  ({ id: "p1" as ProductId, name: "Polo básico", description: null, photoIds: [], currency: "PEN", options, variants, categories: [] });
const variant = (id: string, attributes: Record<string, string>, salePrice: number, stock: number, volumePrices: StoredCatalogProduct["variants"][number]["volumePrices"] = []) =>
  ({ id: id as VariantId, attributes, salePrice, stock, volumePrices, photoId: null as ImageId | null });
const urlMap = (...urls: readonly (readonly [string, string])[]) => new Map(urls.map(([id, url]) => [id as ImageId, url] as const));

test("shows «Desde» price when variants of a product have different prices", () => {
  const polo = toCatalogProduct(product([variant("m", { Talla: "M", Color: "Negro" }, 45, 3), variant("l", { Talla: "L", Color: "Negro" }, 49, 0)],
    [{ name: "Talla", values: ["M", "L"] }, { name: "Color", values: ["Negro"] }]), new Map());
  expect(polo.price).toEqual({ kind: "from", amount: { amount: 45, currency: "PEN" } });
  expect(polo.soldOut).toBe(false);
  expect(polo.attributes).toEqual([{ name: "Talla", values: ["M", "L"] }, { name: "Color", values: ["Negro"] }]);
  expect(polo.variants.map(({ maxQuantity }) => maxQuantity)).toEqual([3, 0]);

  const single = toCatalogProduct(product([variant("a", {}, 30, 500), variant("b", {}, 30, 0)]), urlMap(["i1", "https://img/a.png"]));
  expect(single.price).toEqual({ kind: "single", amount: { amount: 30, currency: "PEN" } });
  expect(single.variants[0].maxQuantity).toBe(99);
  expect(toCatalogProduct(product([variant("x", {}, 10, 0)]), new Map()).soldOut).toBe(true);
});

test("each variant carries its volume price tiers in the product currency, none when it has no tiers", () => {
  const paleta = toCatalogProduct(product([variant("u", {}, 6, 50, [{ minQuantity: 6, unitPrice: 5.5 }, { minQuantity: 12, unitPrice: 5 }]), variant("c", {}, 120, 5)]), new Map());
  expect(paleta.variants[0].volumePrices).toEqual([{ minQuantity: 6, unitPrice: { amount: 5.5, currency: "PEN" } }, { minQuantity: 12, unitPrice: { amount: 5, currency: "PEN" } }]);
  expect(paleta.variants[1].volumePrices).toEqual([]);
});

test("catalog selectors follow saved order and hide values without active variants", () => {
  // Color is saved before Talla; Azul, M and XL are used by no active variant.
  const polo = toCatalogProduct(product([variant("sn", { Color: "Negro", Talla: "S" }, 45, 3), variant("ln", { Color: "Negro", Talla: "L" }, 45, 1)],
    [{ name: "Color", values: ["Negro", "Azul"] }, { name: "Talla", values: ["S", "M", "L", "XL"] }]), new Map());
  expect(polo.attributes).toEqual([{ name: "Color", values: ["Negro"] }, { name: "Talla", values: ["S", "L"] }]);
  const noOptionValues = toCatalogProduct(product([variant("a", {}, 30, 2)], [{ name: "Color", values: ["Negro"] }]), new Map());
  expect(noOptionValues.attributes).toEqual([]);
});

test("a card is single priced when the active variants share a price and from otherwise", () => {
  const card = { id: "p1" as ProductId, name: "Polo", imageId: null, currency: "PEN" as const, prices: [45], soldOut: false };
  expect(toCatalogCard(card, null).price).toEqual({ kind: "single", amount: { amount: 45, currency: "PEN" } });
  expect(toCatalogCard({ ...card, prices: [45, 49], soldOut: true }, "https://img/a.png")).toMatchObject({ price: { kind: "from" }, soldOut: true, imageUrl: "https://img/a.png" });
});

test("the catalog product keeps every category in assignment order", () => {
  const categories = [{ id: "c2" as CategoryId, name: "Liquidación" }, { id: "c1" as CategoryId, name: "Polos" }];
  const polo = toCatalogProduct({ ...product([variant("a", {}, 30, 2)]), categories }, new Map());
  expect(polo.categories).toEqual(categories);
});

const withPhotos = (variants: StoredCatalogProduct["variants"], photoIds: readonly string[]): StoredCatalogProduct => ({ ...product(variants), photoIds: photoIds as ImageId[] });

test("gives each catalog variant the position of its chosen photo among resolved photos", () => {
  const rojo = { ...variant("r", { Color: "Rojo" }, 45, 2), photoId: "p3" as ImageId };
  const polo = toCatalogProduct(withPhotos([rojo, variant("a", { Color: "Azul" }, 45, 2)], ["p1", "p2", "p3"]),
    urlMap(["p1", "https://img/1"], ["p2", "https://img/2"], ["p3", "https://img/3"]));
  expect(polo.photoUrls).toEqual(["https://img/1", "https://img/2", "https://img/3"]);
  expect(polo.variants.map(({ photoIndex }) => photoIndex)).toEqual([2, null]);
});

test("a chosen photo that did not resolve leaves the variant without a photo index", () => {
  const rojo = { ...variant("r", { Color: "Rojo" }, 45, 2), photoId: "p2" as ImageId };
  const negro = { ...variant("n", { Color: "Negro" }, 45, 2), photoId: "p3" as ImageId };
  const polo = toCatalogProduct(withPhotos([rojo, negro], ["p1", "p2", "p3"]), urlMap(["p1", "https://img/1"], ["p3", "https://img/3"]));
  expect(polo.photoUrls).toEqual(["https://img/1", "https://img/3"]);
  expect(polo.variants.map(({ photoIndex }) => photoIndex)).toEqual([null, 1]);
});

const pen = (amount: number) => ({ amount, currency: "PEN" as const });

test("with 20 % a card and its product show the lowest reduced price and strike through that variant's price", () => {
  const promotions = [{ kind: "percent" as const, percent: 20 }];
  const card = toCatalogCard({ id: "p1" as ProductId, name: "Polo", imageId: null, currency: "PEN", prices: [60, 50], soldOut: false }, null);
  expect(promoteCard(card, promotions)).toEqual({ id: "p1", name: "Polo", imageUrl: null, soldOut: false, price: { kind: "from", amount: pen(40), regular: pen(50) } });
  const polo = promoteProduct(toCatalogProduct(product([variant("a", {}, 50, 2)]), new Map()), promotions);
  expect(polo.price).toEqual({ kind: "single", amount: pen(40), regular: pen(50) });
  expect(polo.variants[0]).toMatchObject({ price: pen(50), promotions });
});

test("an amount that reaches a price does not reduce that variant", () => {
  const card = toCatalogCard({ id: "p1" as ProductId, name: "Polo", imageId: null, currency: "PEN", prices: [8, 50], soldOut: false }, null);
  expect(promoteCard(card, [{ kind: "amount", amount: pen(10) }]).price).toEqual({ kind: "from", amount: pen(8) });
});
