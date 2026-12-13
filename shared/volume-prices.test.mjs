import assert from "node:assert/strict";
import { test } from "node:test";
import { multiply } from "./money.ts";
import { checkVolumePrices, resolveLineUnitPrice, resolveUnitPrice, salePriceConflict, volumePriceLimits } from "./volume-prices.ts";

const pen = (amount) => ({ amount, currency: "PEN" });
const tier = (minQuantity, amount) => ({ minQuantity, unitPrice: pen(amount) });
const pricing = (sale, ...tiers) => ({ salePrice: pen(sale), volumePrices: tiers });
const tiered = pricing(10, tier(10, 8), tier(50, 6));
const row = (minQuantity, unitPrice) => ({ minQuantity, unitPrice });
const reasons = (issues) => issues.map((issue) => [issue.tierIndex, issue.field, issue.reason]);

test("charges the sale price below the first tier and the highest reached tier from its minimum: 9, 10, 49, 50 and 200 units", () => {
  const prices = [9, 10, 49, 50, 200].map((quantity) => resolveUnitPrice(tiered, quantity).amount);
  assert.deepEqual(prices, [10, 8, 8, 6, 6]);
  assert.deepEqual(resolveUnitPrice(pricing(10, tier(50, 6), tier(10, 8)), 60), pen(6));
});

test("charges the sale price for every quantity when the variant has no volume prices", () => {
  for (const quantity of [1, 2, 10_000]) assert.deepEqual(resolveUnitPrice(pricing(10), quantity), pen(10));
});

test("a new line resolves; a kept line with the same quantity keeps its stored unit price even when tiers changed", () => {
  assert.deepEqual(resolveLineUnitPrice({ kind: "new", pricing: tiered }, 12), pen(8));
  assert.deepEqual(resolveLineUnitPrice({ kind: "kept", unitPrice: pen(9), quantity: 12, pricing: tiered }, 12), pen(9));
  assert.deepEqual(resolveLineUnitPrice({ kind: "kept", unitPrice: pen(9), quantity: 12, pricing: null }, 12), pen(9));
});

test("a kept line whose quantity changes takes the resolved price with the current sale price when the variant has tiers", () => {
  const basis = { kind: "kept", unitPrice: pen(8), quantity: 12, pricing: tiered };
  assert.deepEqual(resolveLineUnitPrice(basis, 5), pen(10));
  assert.deepEqual(resolveLineUnitPrice(basis, 60), pen(6));
});

test("a kept line whose quantity changes keeps its stored price when the variant has no tiers", () => {
  assert.deepEqual(resolveLineUnitPrice({ kind: "kept", unitPrice: pen(8), quantity: 12, pricing: pricing(10) }, 5), pen(8));
  assert.deepEqual(resolveLineUnitPrice({ kind: "kept", unitPrice: pen(8), quantity: 12, pricing: null }, 5), pen(8));
});

test("a kept line sold at a removed tier keeps that price when lowered", () => {
  assert.deepEqual(resolveLineUnitPrice({ kind: "kept", unitPrice: pen(8), quantity: 12, pricing: pricing(10) }, 11), pen(8));
});

test("line amounts are unit price times quantity with no rounding: 12 × 8.00 is 96.00", () => {
  const unit = resolveUnitPrice(tiered, 12);
  const line = multiply(unit)(12);
  assert.equal(line.success, true);
  assert.deepEqual(line.data, pen(96));
});

test("refuses minimum 1, 0, a fraction and 10,000 with INVALID_MIN_QUANTITY", () => {
  assert.deepEqual(volumePriceLimits, { maxTiers: 5, minQuantity: 2, maxQuantity: 9_999 });
  for (const bad of [1, 0, 2.5, 10_000, -3]) {
    const issues = checkVolumePrices([row(bad, 8)], 10);
    assert.deepEqual(reasons(issues), [[0, "minQuantity", "INVALID_MIN_QUANTITY"]], `minimum ${bad}`);
  }
  assert.deepEqual(checkVolumePrices([row(2, 8), row(9_999, 7)], 10), []);
});

test("marks the second tier that starts at the same quantity as DUPLICATE_MIN_QUANTITY", () => {
  const issues = checkVolumePrices([row(10, 8), row(10, 7)], 10);
  assert.deepEqual(reasons(issues), [[1, "minQuantity", "DUPLICATE_MIN_QUANTITY"]]);
});

test("marks a tier price equal to or above the sale price as NOT_BELOW_SALE_PRICE with the sale price as reference", () => {
  for (const price of [10, 12]) {
    const issues = checkVolumePrices([row(10, price)], 10);
    assert.deepEqual(reasons(issues), [[0, "unitPrice", "NOT_BELOW_SALE_PRICE"]]);
    assert.deepEqual(issues[0].reference, { minQuantity: null, unitPrice: 10 });
  }
});

test("marks the higher-minimum tier whose price does not go down as NOT_DECREASING with the lower tier as reference, whatever the row order", () => {
  const ordered = checkVolumePrices([row(10, 8), row(50, 8)], 10);
  assert.deepEqual(reasons(ordered), [[1, "unitPrice", "NOT_DECREASING"]]);
  assert.deepEqual(ordered[0].reference, { minQuantity: 10, unitPrice: 8 });
  const reversed = checkVolumePrices([row(50, 9), row(10, 8)], 10);
  assert.deepEqual(reasons(reversed), [[0, "unitPrice", "NOT_DECREASING"]]);
  assert.deepEqual(reversed[0].reference, { minQuantity: 10, unitPrice: 8 });
  assert.deepEqual(checkVolumePrices([row(50, 6), row(10, 8)], 10), []);
});

test("refuses three decimals, zero and amounts above 999,999,999.99", () => {
  assert.deepEqual(reasons(checkVolumePrices([row(10, 7.999)], 10)), [[0, "unitPrice", "INVALID_PRECISION"]]);
  assert.deepEqual(reasons(checkVolumePrices([row(10, 0)], 10)), [[0, "unitPrice", "INVALID_PRICE"]]);
  assert.deepEqual(reasons(checkVolumePrices([row(10, -1)], 10)), [[0, "unitPrice", "INVALID_PRICE"]]);
  assert.deepEqual(reasons(checkVolumePrices([row(10, 1_000_000_000)], null)), [[0, "unitPrice", "INVALID_PRICE"]]);
  assert.deepEqual(checkVolumePrices([row(10, 999_999_999.99)], null), []);
});

test("ignores rows with both fields empty and marks a half-filled row as REQUIRED", () => {
  assert.deepEqual(checkVolumePrices([row(null, null), row(10, 8), row(null, null)], 10), []);
  assert.deepEqual(reasons(checkVolumePrices([row(null, null), row(10, null)], 10)), [[1, "unitPrice", "REQUIRED"]]);
  assert.deepEqual(reasons(checkVolumePrices([row(null, 8)], 10)), [[0, "minQuantity", "REQUIRED"]]);
});

test("skips the sale price comparison when the sale price is empty", () => {
  assert.deepEqual(checkVolumePrices([row(10, 8000)], null), []);
});

test("refuses a sixth tier with TOO_MANY_VOLUME_PRICES", () => {
  const five = [row(2, 9), row(3, 8), row(4, 7), row(5, 6), row(6, 5)];
  assert.deepEqual(checkVolumePrices(five, 10), []);
  const issues = checkVolumePrices([...five, row(7, 4)], 10);
  assert.deepEqual(reasons(issues), [[null, null, "TOO_MANY_VOLUME_PRICES"]]);
  assert.deepEqual(checkVolumePrices([...five, row(null, null)], 10), []);
});

test("salePriceConflict names the lowest-minimum tier when the sale price is not above it and null otherwise", () => {
  const tiers = [{ minQuantity: 50, unitPrice: 6 }, { minQuantity: 10, unitPrice: 8 }];
  assert.equal(salePriceConflict(10, tiers), null);
  assert.deepEqual(salePriceConflict(8, tiers), { minQuantity: 10, unitPrice: 8 });
  assert.deepEqual(salePriceConflict(5, tiers), { minQuantity: 10, unitPrice: 8 });
  assert.deepEqual(salePriceConflict(7, tiers), { minQuantity: 10, unitPrice: 8 });
  assert.equal(salePriceConflict(10, []), null);
});
