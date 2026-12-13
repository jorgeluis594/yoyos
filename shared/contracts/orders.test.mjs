import assert from "node:assert/strict";
import { test } from "node:test";
import { orderCatalogSchema, variantPricesQuerySchema, variantPricesResponseSchema } from "./orders.ts";
import { maxOrderLines } from "../orders-edit.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const catalog = (volumePrices) => [{ id: id(1), name: "Polo", currency: "PEN",
  variants: [{ id: id(2), attributes: { Talla: "M" }, sku: null, price: 10, stock: 3, ...(volumePrices === undefined ? {} : { volumePrices }) }] }];

test("the order catalog carries each variant's tiers as bare numbers and requires the list", () => {
  assert.ok(orderCatalogSchema.safeParse(catalog([])).success);
  assert.deepEqual(orderCatalogSchema.parse(catalog([{ minQuantity: 10, unitPrice: 8 }]))[0].variants[0].volumePrices, [{ minQuantity: 10, unitPrice: 8 }]);
  assert.equal(orderCatalogSchema.safeParse(catalog(undefined)).success, false);
});

test("the order catalog refuses a tier below minimum 2, without a price or with an unknown field", () => {
  assert.equal(orderCatalogSchema.safeParse(catalog([{ minQuantity: 1, unitPrice: 8 }])).success, false);
  assert.equal(orderCatalogSchema.safeParse(catalog([{ minQuantity: 10, unitPrice: 0 }])).success, false);
  assert.equal(orderCatalogSchema.safeParse(catalog([{ minQuantity: 10, unitPrice: 8, extra: true }])).success, false);
});

test("the variant prices query takes one to the line limit of distinct comma separated ids", () => {
  assert.deepEqual(variantPricesQuerySchema.parse({ variantIds: `${id(1)},${id(2)}` }).variantIds, [id(1), id(2)]);
  const many = Array.from({ length: maxOrderLines }, (_, index) => id(index + 1));
  assert.ok(variantPricesQuerySchema.safeParse({ variantIds: many.join(",") }).success);
  assert.equal(variantPricesQuerySchema.safeParse({ variantIds: [...many, id(500)].join(",") }).success, false);
  assert.equal(variantPricesQuerySchema.safeParse({ variantIds: `${id(1)},${id(1)}` }).success, false);
  assert.equal(variantPricesQuerySchema.safeParse({ variantIds: "bad" }).success, false);
  assert.equal(variantPricesQuerySchema.safeParse({ variantIds: "" }).success, false);
  assert.equal(variantPricesQuerySchema.safeParse({ variantIds: id(1), search: "x" }).success, false);
});

test("the variant prices response answers money for the sale price and each tier", () => {
  const row = { variantId: id(1), salePrice: { amount: 10, currency: "PEN" }, volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] };
  assert.ok(variantPricesResponseSchema.safeParse([row]).success);
  assert.ok(variantPricesResponseSchema.safeParse([]).success);
  assert.equal(variantPricesResponseSchema.safeParse([{ ...row, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }]).success, false);
  assert.equal(variantPricesResponseSchema.safeParse([{ ...row, volumePrices: [{ minQuantity: 1, unitPrice: { amount: 8, currency: "PEN" } }] }]).success, false);
});
