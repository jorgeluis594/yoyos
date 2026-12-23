import { expect, test } from "vitest";
import { promoteCard, promoteProduct } from "@core/src/features/catalog/domain/promoted-catalog";
import type { CatalogProduct, ListedCatalogCard } from "@core/src/features/products/domain/catalog-product";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const card = (...prices: number[]): ListedCatalogCard => ({ id: "p1" as ProductId, name: "Polo", imageUrl: null, soldOut: false,
  price: { kind: "from", amount: pen(Math.min(...prices)) }, variantPrices: prices.map(pen) });
const twenty = [{ kind: "percent" as const, percent: 20 }];

test("with 20 % a card and its product show the lowest reduced price and strike through that variant's price", () => {
  expect(promoteCard(card(60, 50), twenty)).toEqual({ id: "p1", name: "Polo", imageUrl: null, soldOut: false, price: { kind: "from", amount: pen(40), regular: pen(50) } });
  const product: CatalogProduct = { id: "p1" as ProductId, name: "Polo", description: null, photoUrls: [], price: { kind: "single", amount: pen(50) }, soldOut: false,
    attributes: [], categories: [], variants: [{ id: "v1" as VariantId, attributes: {}, price: pen(50), maxQuantity: 2, volumePrices: [], photoIndex: null }] };
  const promoted = promoteProduct(product, twenty);
  expect(promoted.price).toEqual({ kind: "single", amount: pen(40), regular: pen(50) });
  expect(promoted.variants[0]).toMatchObject({ price: pen(50), promotions: twenty });
  expect(promoteProduct(product, [])).toBe(product);
});

test("an amount that reaches a price does not reduce that variant", () => {
  expect(promoteCard(card(8, 50), [{ kind: "amount", amount: pen(10) }]).price).toEqual({ kind: "from", amount: pen(8) });
});
