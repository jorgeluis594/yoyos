import { describe, expect, test } from "vitest";
import { parsePriceAmount } from "@core/src/features/products/domain/price-amount";

describe("parsePriceAmount", () => {
  test("reads texts and numbers into integer cents", () => {
    expect(parsePriceAmount("59.90")).toEqual({ success: true, data: 5990 });
    expect(parsePriceAmount(" 59,9 ")).toEqual({ success: true, data: 5990 });
    expect(parsePriceAmount(59.9)).toEqual({ success: true, data: 5990 });
    expect(parsePriceAmount("10")).toEqual({ success: true, data: 1000 });
  });
  test("refuses a price with three decimals instead of rounding it", () => {
    for (const raw of ["59.999", 0.001, "10.500", "1,500", "1.500", "1.000"]) expect(parsePriceAmount(raw)).toMatchObject({ success: false, error: { reason: "INVALID_PRECISION" } });
  });
  test("refuses text that is not a plain amount or above the stored maximum", () => {
    for (const raw of ["", "abc", "-1", "1e3", "S/ 10", NaN, null, undefined, {}, "9999999999999.00"]) expect(parsePriceAmount(raw)).toMatchObject({ success: false, error: { reason: "INVALID_PRICE" } });
  });
});
