import { describe, expect, test } from "vitest";
import { parsePriceCents } from "@core/src/features/products/domain/price-cents";

describe("parsePriceCents", () => {
  test("reads texts and numbers into integer cents", () => {
    expect(parsePriceCents("59.90")).toEqual({ success: true, data: 5990 });
    expect(parsePriceCents(" 59,9 ")).toEqual({ success: true, data: 5990 });
    expect(parsePriceCents(59.9)).toEqual({ success: true, data: 5990 });
    expect(parsePriceCents("10")).toEqual({ success: true, data: 1000 });
    expect(parsePriceCents("10.500")).toEqual({ success: true, data: 1050 });
  });
  test("refuses a price with three decimals instead of rounding it", () => {
    expect(parsePriceCents("59.999")).toMatchObject({ success: false, error: { reason: "INVALID_PRECISION" } });
    expect(parsePriceCents(0.001)).toMatchObject({ success: false, error: { reason: "INVALID_PRECISION" } });
  });
  test("refuses text that is not a plain amount", () => {
    for (const raw of ["", "abc", "-1", "1e3", "S/ 10", NaN, null, undefined, {}]) expect(parsePriceCents(raw)).toMatchObject({ success: false, error: { reason: "INVALID_PRICE" } });
  });
});
