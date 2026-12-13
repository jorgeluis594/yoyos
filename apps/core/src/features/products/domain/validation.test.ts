import { describe, expect, test } from "vitest";
import { salePriceConflictIssues, volumePriceIssues } from "@core/src/features/products/domain/validation";

const variant = { scope: "variant", variantId: "v-1" } as const;
const newVariant = { scope: "newVariant", index: 2 } as const;

describe("volume price validation", () => {
  test("maps each volume price issue to the variant, the tier index and the field", () => {
    const issues = volumePriceIssues([{ minQuantity: 10, unitPrice: 10 }, { minQuantity: 20, unitPrice: 8 }, { minQuantity: 20, unitPrice: 7 }, { minQuantity: 50, unitPrice: 8 }], 10, variant);
    expect(issues).toEqual([
      expect.objectContaining({ scope: "variant", variantId: "v-1", field: "volumePrices", tierIndex: 0, reason: "NOT_BELOW_SALE_PRICE" }),
      expect.objectContaining({ scope: "variant", variantId: "v-1", field: "volumePrices", tierIndex: 2, reason: "DUPLICATE_MIN_QUANTITY" }),
      expect.objectContaining({ scope: "variant", variantId: "v-1", field: "volumePrices", tierIndex: 3, reason: "NOT_DECREASING" }),
    ]);
    expect(volumePriceIssues([{ minQuantity: 1, unitPrice: 5 }], 10, newVariant)).toEqual([
      expect.objectContaining({ scope: "newVariant", index: 2, field: "volumePrices", tierIndex: 0, reason: "INVALID_MIN_QUANTITY" }),
    ]);
  });

  test("a sixth tier is reported on the variant without a tier index", () => {
    const rows = [2, 3, 4, 5, 6, 7].map((minQuantity, index) => ({ minQuantity, unitPrice: 9 - index }));
    const issues = volumePriceIssues(rows, 10, variant);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ field: "volumePrices", reason: "TOO_MANY_VOLUME_PRICES" });
    expect(issues[0]).not.toHaveProperty("tierIndex");
  });

  test("accepts a valid list and an empty one", () => {
    expect(volumePriceIssues([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }], 10, variant)).toEqual([]);
    expect(volumePriceIssues([], 10, variant)).toEqual([]);
  });

  test("refuses a new sale price at or below a stored tier with SALE_PRICE_NOT_ABOVE_VOLUME_PRICE on salePrice", () => {
    const issues = salePriceConflictIssues(7, [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }], variant);
    expect(issues).toEqual([{ scope: "variant", variantId: "v-1", field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 8, minQuantity: 10,
      message: expect.any(String) }]);
    expect(issues[0]).not.toHaveProperty("tierIndex");
    expect(salePriceConflictIssues(8, [{ minQuantity: 10, unitPrice: 8 }], variant)).toHaveLength(1);
    expect(salePriceConflictIssues(8.01, [{ minQuantity: 10, unitPrice: 8 }], variant)).toEqual([]);
  });

  test("accepts lowering the sale price when the same request lowers the tiers below it", () => {
    expect(volumePriceIssues([{ minQuantity: 10, unitPrice: 6 }], 7, variant)).toEqual([]);
  });
});
