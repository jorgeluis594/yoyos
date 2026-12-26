import { expect, test } from "vitest";
import { quickCashAmounts } from "@core/src/features/in-store-sales/presentation/cash-amounts";

test.each([
  [134, "PEN", [140, 150, 200]],
  [45, "PEN", [50, 100, 200]],
  [8.5, "PEN", [10, 20, 50]],
  // An amount that is already round is the exact one.
  [100, "PEN", [200]],
  [1234.5, "PEN", [1240, 1250, 1300]],
  [34, "USD", [35, 40, 50]],
  [34_500, "COP", [35_000, 40_000, 50_000]],
] as const)("offers the next bills for %s %s", (amount, currency, expected) => {
  expect(quickCashAmounts(amount, currency)).toEqual(expected);
});

test("offers nothing without an amount", () => { expect(quickCashAmounts(0, "PEN")).toEqual([]); });

test("every currency offers amounts above the total", () => {
  for (const currency of ["PEN", "USD", "COP", "ARS", "CLP", "BRL"] as const)
    expect(quickCashAmounts(7_300, currency).every((value) => value > 7_300)).toBe(true);
});
