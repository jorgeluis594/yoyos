import { describe, expect, test } from "vitest";
import type { Promotion } from "@shared/discounts";
import type { VariantPricing } from "@shared/volume-prices";
import { asksLowerPrice, cheapestUnitPrice } from "@core/src/features/orders/domain/lower-price";

const soles = (amount: number) => ({ amount, currency: "PEN" as const });
const pricing = (salePrice: number, volumePrices: VariantPricing["volumePrices"] = []): VariantPricing => ({ salePrice: soles(salePrice), volumePrices });

describe("asksLowerPrice", () => {
  test("«2 por 60» is a lower price at 70 and not with a promotion at 60", () => {
    const stated = { amount: 60, per: "not_explicit" as const };
    expect(asksLowerPrice(stated, 2, soles(35))).toBe(true);
    const promotion = { id: "p", name: "2x60", value: { kind: "amount", amount: soles(5) } } as unknown as Promotion;
    const charged = cheapestUnitPrice([{ pricing: pricing(35), promotions: [promotion] }], 2)!;
    expect(charged).toEqual(soles(30));
    expect(asksLowerPrice(stated, 2, charged)).toBe(false);
    expect(asksLowerPrice({ amount: 30, per: "unit" }, 2, charged)).toBe(false);
  });

  test("a price for a lot, with volume prices, and one for a pending are compared with what the order charges", () => {
    const tiered = [{ pricing: pricing(40, [{ minQuantity: 3, unitPrice: soles(30) }]), promotions: [] }, { pricing: pricing(50), promotions: [] }];
    expect(cheapestUnitPrice(tiered, 3)).toEqual(soles(30));
    expect(asksLowerPrice({ amount: 90, per: "lot" }, 3, cheapestUnitPrice(tiered, 3)!)).toBe(false);
    expect(asksLowerPrice({ amount: 89.9, per: "lot" }, 3, cheapestUnitPrice(tiered, 3)!)).toBe(true);
    // The same words for one unit are compared with the sale price.
    expect(asksLowerPrice({ amount: 35, per: "unit" }, 1, cheapestUnitPrice(tiered, 1)!)).toBe(true);
    expect(cheapestUnitPrice([], 1)).toBeNull();
  });
});
