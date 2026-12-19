import assert from "node:assert/strict";
import test from "node:test";
import { adjustmentRowIssue, parseAdjustmentQuantity, resultingStock } from "./stock-adjustment.ts";

test("a typed «-2» on stock 3 gives resulting stock 1", () => {
  const parsed = parseAdjustmentQuantity("-2");
  assert.deepEqual(parsed, { success: true, data: -2 });
  assert.equal(resultingStock(3, parsed.data), 1);
  assert.deepEqual(parseAdjustmentQuantity("−2"), { success: true, data: -2 });
  assert.deepEqual(parseAdjustmentQuantity(" +5 "), { success: true, data: 5 });
  assert.equal(adjustmentRowIssue("-2", 3), null);
});

test("an empty or zero quantity, a decimal and a subtraction above the shown stock are row issues", () => {
  assert.equal(adjustmentRowIssue("", 3), "REQUIRED");
  assert.equal(adjustmentRowIssue("  ", 3), "REQUIRED");
  assert.equal(adjustmentRowIssue("0", 3), "ZERO");
  assert.equal(adjustmentRowIssue("-0", 3), "ZERO");
  assert.equal(adjustmentRowIssue("1.5", 3), "NOT_WHOLE");
  assert.equal(adjustmentRowIssue("1,5", 3), "NOT_WHOLE");
  assert.equal(adjustmentRowIssue("abc", 3), "NOT_A_NUMBER");
  assert.equal(adjustmentRowIssue("-4", 3), "BELOW_STOCK");
  assert.equal(adjustmentRowIssue("-3", 3), null);
  assert.equal(adjustmentRowIssue("99999999999999999999", 3), "TOO_LARGE");
});
