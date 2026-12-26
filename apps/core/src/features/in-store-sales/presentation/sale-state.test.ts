import { expect, test } from "vitest";
import { limitReached, saleReducer, unitsOf, type SaleLine } from "@core/src/features/in-store-sales/presentation/sale-state";

const variant = (variantId: string) => ({ variantId, productId: variantId, productName: variantId, imageUrl: null, variantAttributes: {}, sku: null,
  unitPrice: { amount: 10, currency: "PEN" as const }, available: 99, volumePrices: [] });
const line = (variantId: string, quantity = 1, short: number | null = null): SaleLine => ({ variant: variant(variantId), quantity, short, unavailable: false });

test("says which limit keeps a unit out of the sale", () => {
  const full = Array.from({ length: 100 }, (_, index) => line(`v${index}`));
  expect(limitReached(full, "other")).toBe("lines");
  expect(limitReached(full, "v0")).toBeNull();
  expect(limitReached([line("v0", 9999)], "v0")).toBe("quantity");
});

test("forgets an old shortage when the variant is read again or a later refusal leaves it out", () => {
  const lines = [line("a", 3, 2), line("b", 3, 1)];
  expect(saleReducer(lines, { type: "add", variant: variant("a") })[0]?.short).toBeNull();
  expect(saleReducer(lines, { type: "short", lines: [{ variantId: "b", available: 0 }] }).map((item) => item.short)).toEqual([null, 0]);
});

test("the last product added goes on top, also when it was already in the sale", () => {
  const lines = saleReducer([line("a"), line("b", 2)], { type: "add", variant: variant("b") });
  expect(lines.map((item) => [item.variant.variantId, item.quantity])).toEqual([["b", 3], ["a", 1]]);
  expect(saleReducer(lines, { type: "add", variant: variant("c") }).map((item) => item.variant.variantId)).toEqual(["c", "b", "a"]);
  expect(unitsOf(lines)).toBe(4);
});
