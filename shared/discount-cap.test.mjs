import assert from "node:assert/strict";
import { test } from "node:test";
import { sellerCapOf } from "./discount-cap.ts";

const pen = (amount) => ({ amount, currency: "PEN" });
const percent = (value) => ({ kind: "percent", percent: value });
const amount = (value) => ({ kind: "amount", amount: pen(value) });
const line = (key, regular, quantity = 1, manual = null, promotions = []) => ({ key, regularUnitPrice: pen(regular), quantity, promotions, manual });
const cap = (lines, extra = {}) => sellerCapOf({ percent: 10, lines, order: null, target: "a", saved: null, ...extra });

test("the maximum is the whole order's and the others are what the other discounts take off", () => {
  const seller = cap([line("a", 50), line("b", 50, 1, percent(8))]);
  assert.deepEqual([seller.maximum, seller.others], [pen(10), pen(4)]);
  assert.equal(seller.refuses(percent(12)), false);
  assert.equal(seller.refuses(percent(13)), true);
  const order = cap([line("a", 100)], { order: amount(4) });
  assert.deepEqual(order.others, pen(4));
  assert.equal(order.refuses(amount(6)), false);
  assert.equal(order.refuses(amount(6.01)), true);
});

test("a cap used up refuses any new value and allows lowering the stored one", () => {
  const used = cap([line("a", 100, 1, amount(30))], { saved: amount(30) });
  assert.equal(used.refuses(amount(20)), false);
  assert.equal(used.refuses(amount(31)), true);
  assert.equal(cap([line("a", 50), line("b", 50, 1, percent(20))]).refuses(percent(1)), true);
});

test("without a cap only the stored discount or a lower one is accepted", () => {
  const none = cap([line("a", 100, 1, percent(30))], { percent: null, saved: percent(30) });
  assert.deepEqual([none.blocked, none.maximum], [true, null]);
  assert.equal(none.refuses(percent(20)), false);
  assert.equal(none.refuses(percent(31)), true);
});

test("a percentage equal to the cap never fails by rounding", () => {
  assert.equal(cap([line("a", 10.06, 100)]).refuses(percent(10)), false);
});
