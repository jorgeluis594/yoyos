import { expect, test } from "vitest";
import { defaultSalesNoteSeries, maxDocumentNumber, parseSalesNoteSeries, parseSeries } from "@core/src/features/invoicing/infrastructure/countries/peru/series";

test("a consumer series starts with B and a business series with F, followed by three letters or digits", () => {
  expect(parseSeries("consumer", "B001").success).toBe(true);
  expect(parseSeries("business", "F0A1").success).toBe(true);
  for (const [kind, value] of [["consumer", "F001"], ["business", "B001"], ["consumer", "B01"], ["consumer", "B0001"], ["business", "f001"]] as const) {
    expect(parseSeries(kind, value)).toEqual({ success: false, error: { code: "INVALID_SERIES", message: expect.any(String) } });
  }
});

test("the submission number has at most 8 digits", () => {
  expect(maxDocumentNumber).toBe(99_999_999);
});

test("accepts a four-character sales note series not starting with B or F and refuses B002 and F001", () => {
  for (const value of ["NV01", "N001", "0001", "AB12"]) expect(parseSalesNoteSeries(value).success).toBe(true);
  for (const value of ["B002", "F001", "NV1", "NV001", "nv01", "NV 1", ""]) {
    expect(parseSalesNoteSeries(value)).toEqual({ success: false, error: { code: "INVALID_SERIES", message: expect.any(String) } });
  }
  expect(defaultSalesNoteSeries).toBe("NV01");
});
