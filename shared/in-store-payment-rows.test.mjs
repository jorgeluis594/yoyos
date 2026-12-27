import assert from "node:assert/strict";
import test from "node:test";
import { checkRows, quickCashAmounts, rowsFor, withoutRow, withRemainder } from "./in-store-payment-rows.ts";

const total = { amount: 89, currency: "PEN" };
const row = (paymentMethodId, amount, typed = false, received = "") => ({ paymentMethodId, amount, received, typed });
const amounts = (rows) => rows.map((item) => item.amount);

test("the last row takes what is left", () => {
  // The card row typed as 50 leaves the untouched cash row with the rest.
  assert.deepEqual(amounts(withRemainder([row("cash", "89.00"), row("card", "50", true)], total)), ["39.00", "50"]);
  assert.deepEqual(amounts(withRemainder([row("cash", "39", true), row("card", "")], total)), ["39", "50.00"]);
  const short = [row("cash", "50", true), row("card", "30", true)];
  assert.deepEqual(withRemainder(short, total), short);
  const check = checkRows(short, total, () => false);
  assert.deepEqual([check.missing, check.valid], [9, false]);
});

test("a changed total goes to the row nobody typed that had the rest", () => {
  const more = { amount: 119, currency: "PEN" };
  const fit = (...rows) => amounts(rowsFor({ rows, total }, more));
  assert.deepEqual(fit(row("cash", "89.00", false, "100")), ["119.00"]);
  assert.deepEqual(fit(row("cash", "20", true), row("card", "69.00")), ["20", "99.00"]);
  assert.deepEqual(fit(row("cash", "20", true), row("card", "69", true)), ["20", "69"]);
  // The second was added and left empty: the old total of the first is not completed with it.
  assert.deepEqual(fit(row("cash", "89.00"), row("card", "")), ["119.00", ""]);
  const same = [row("cash", "89.00"), row("card", "")];
  assert.equal(rowsFor({ rows: same, total }, total), same);
});

test("received below the row's amount is an error", () => {
  const cash = (item) => item.paymentMethodId === "cash";
  const short = checkRows([row("cash", "39", true, "30")], { amount: 39, currency: "PEN" }, cash);
  assert.deepEqual([short.valid, short.rows[0].shortReceived], [false, true]);
  const over = checkRows([row("cash", "89", true, "100")], total, cash);
  assert.deepEqual([over.valid, over.change.amount], [true, 11]);
  const exact = checkRows([row("cash", "89", true)], total, cash);
  assert.deepEqual([exact.valid, exact.change.amount], [true, 0]);
});

test("removing payments leaves the last one with the whole total again", () => {
  const left = withoutRow([row("cash", "20", true), row("cash", "69.00")], 1, total);
  assert.deepEqual(left, [row("cash", "89.00")]);
  assert.equal(checkRows(left, total, () => true).valid, true);
});

for (const [amount, currency, expected] of [
  [134, "PEN", [140, 150, 200]],
  [45, "PEN", [50, 100, 200]],
  [8.5, "PEN", [10, 20, 50]],
  // An amount that is already round is the exact one.
  [100, "PEN", [200]],
  [1234.5, "PEN", [1240, 1250, 1300]],
  [34, "USD", [35, 40, 50]],
  [34_500, "COP", [35_000, 40_000, 50_000]],
]) test(`offers the next bills for ${amount} ${currency}`, () => { assert.deepEqual(quickCashAmounts(amount, currency), expected); });

test("offers nothing without an amount", () => { assert.deepEqual(quickCashAmounts(0, "PEN"), []); });

test("every currency offers amounts above the total", () => {
  for (const currency of ["PEN", "USD", "COP", "ARS", "CLP", "BRL"])
    assert.equal(quickCashAmounts(7_300, currency).every((value) => value > 7_300), true);
});
