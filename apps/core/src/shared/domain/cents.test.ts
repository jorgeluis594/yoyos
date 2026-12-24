import { expect, test } from "vitest";
import { averageCents, centsOf, roundHalfUp } from "@core/src/shared/domain/cents";

test("rounds the average ticket half up to the cent", () => {
  expect(averageCents(10_000, 3)).toBe(3_333);
  expect(averageCents(10_001, 2)).toBe(5_001);
  expect(averageCents(1, 2)).toBe(1);
  expect(averageCents(0, 0)).toBe(0);
  expect(centsOf({ amount: 640.1 })).toBe(64_010);
  expect(centsOf({ amount: 0.29 })).toBe(29);
});

test("rounds half up on the magnitude of a negative quotient", () => {
  expect(roundHalfUp(-29, 2)).toBe(-15);
  expect(roundHalfUp(29, 2)).toBe(15);
  expect(roundHalfUp(-1, 3)).toBe(0);
});
