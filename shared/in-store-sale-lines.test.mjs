import assert from "node:assert/strict";
import test from "node:test";
import { limitReached, saleReducer, unitsOf } from "./in-store-sale-lines.ts";

const variant = (variantId) => ({ variantId, productId: variantId, productName: variantId, imageUrl: null, variantAttributes: {}, sku: null,
  unitPrice: { amount: 10, currency: "PEN" }, available: 99, volumePrices: [] });
const line = (variantId, quantity = 1, short = null) => ({ variant: variant(variantId), quantity, short, unavailable: false });

test("says which limit keeps a unit out of the sale", () => {
  const full = Array.from({ length: 100 }, (_, index) => line(`v${index}`));
  assert.equal(limitReached(full, "other"), "lines");
  assert.equal(limitReached(full, "v0"), null);
  assert.equal(limitReached([line("v0", 9999)], "v0"), "quantity");
});

test("forgets an old shortage when the variant is read again or a later refusal leaves it out", () => {
  const lines = [line("a", 3, 2), line("b", 3, 1)];
  assert.equal(saleReducer(lines, { type: "add", variant: variant("a") })[0]?.short, null);
  assert.deepEqual(saleReducer(lines, { type: "short", lines: [{ variantId: "b", available: 0 }] }).map((item) => item.short), [null, 0]);
});

test("the last product added goes on top, also when it was already in the sale", () => {
  const lines = saleReducer([line("a"), line("b", 2)], { type: "add", variant: variant("b") });
  assert.deepEqual(lines.map((item) => [item.variant.variantId, item.quantity]), [["b", 3], ["a", 1]]);
  assert.deepEqual(saleReducer(lines, { type: "add", variant: variant("c") }).map((item) => item.variant.variantId), ["c", "b", "a"]);
  assert.equal(unitsOf(lines), 4);
});
