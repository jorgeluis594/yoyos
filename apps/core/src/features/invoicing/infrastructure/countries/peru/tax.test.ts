import { describe, expect, test } from "vitest";
import { splitTaxIncluded } from "@core/src/features/invoicing/infrastructure/countries/peru/tax";

describe("splitTaxIncluded", () => {
  test("splits S/ 89.00 into a base of 75.42 and an tax of 13.58", () => {
    expect(splitTaxIncluded(8900n)).toEqual({ baseCents: 7542n, taxCents: 1358n });
  });
  test("rounds the base half up from the third decimal", () => {
    expect(splitTaxIncluded(70001n)).toEqual({ baseCents: 59323n, taxCents: 10678n });
    expect(splitTaxIncluded(1n)).toEqual({ baseCents: 1n, taxCents: 0n });
  });
  test("base plus tax equal the line total to the cent for every amount from 0.01 to 100.00", () => {
    for (let cents = 1n; cents <= 10000n; cents += 1n) {
      const { baseCents, taxCents } = splitTaxIncluded(cents);
      expect(baseCents + taxCents).toBe(cents);
      const exact = Number(cents) * 100 / 118;
      expect(Math.abs(Number(baseCents) - exact)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });
});
