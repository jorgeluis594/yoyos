import { expect, test } from "vitest";
import { checkNextNumber, parseFiscalProfile } from "@core/src/features/invoicing/domain/peru/fiscal-profile";

const complete = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { boleta: { series: "B001", nextNumber: "124" }, factura: { series: "F001", nextNumber: "1" } },
};
const withIssuer = (issuer: Partial<typeof complete.issuer>) => ({ ...complete, issuer: { ...complete.issuer, ...issuer } });
const withSeries = (series: Partial<typeof complete.series>) => ({ ...complete, series: { ...complete.series, ...series } });
const issuesOf = (value: unknown) => {
  const parsed = parseFiscalProfile(value);
  if (parsed.success) throw new Error("Expected the profile to be refused");
  return parsed.error.issues;
};

test("accepts a complete profile with B001 next 124 and F001 next 1", () => {
  const parsed = parseFiscalProfile(complete);
  expect(parsed).toEqual({ success: true, data: {
    issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
    series: { boleta: { series: "B001", nextNumber: 124 }, factura: { series: "F001", nextNumber: 1 } },
  } });
});

test("rejects a RUC that does not have 11 digits starting with 1 or 2", () => {
  for (const taxId of ["30601234567", "2060123456", "206012345678", "2060123456a"]) expect(issuesOf(withIssuer({ taxId }))).toEqual([{ field: "issuer.taxId", rule: "format" }]);
  expect(issuesOf(withIssuer({ taxId: "  " }))).toEqual([{ field: "issuer.taxId", rule: "required" }]);
});

test("requires razón social and address, limits the three texts to 200 characters and keeps the trade name optional", () => {
  expect(issuesOf(withIssuer({ legalName: " ", address: "" })).map(({ field, rule }) => `${field}:${rule}`)).toEqual(["issuer.legalName:required", "issuer.address:required"]);
  expect(issuesOf(withIssuer({ legalName: "a".repeat(201), tradeName: "b".repeat(201), address: "c".repeat(201) })).map(({ field }) => field))
    .toEqual(["issuer.legalName", "issuer.tradeName", "issuer.address"]);
  const parsed = parseFiscalProfile(withIssuer({ tradeName: "  Kira  " }));
  expect(parsed.success && parsed.data.issuer.tradeName).toBe("Kira");
});

test("requires a district that exists in the Peru geography", () => {
  expect(issuesOf(withIssuer({ districtCode: "" }))).toEqual([{ field: "issuer.districtCode", rule: "required" }]);
  expect(issuesOf(withIssuer({ districtCode: "999999" }))).toEqual([{ field: "issuer.districtCode", rule: "format" }]);
});

test("rejects a boleta series that does not start with B and a factura series that does not start with F", () => {
  expect(issuesOf(withSeries({ boleta: { series: "F001", nextNumber: "1" } }))).toEqual([{ field: "series.boleta.series", rule: "format" }]);
  expect(issuesOf(withSeries({ factura: { series: "B001", nextNumber: "1" } }))).toEqual([{ field: "series.factura.series", rule: "format" }]);
  expect(issuesOf(withSeries({ boleta: { series: "B01", nextNumber: "1" } }))).toEqual([{ field: "series.boleta.series", rule: "format" }]);
  expect(issuesOf(withSeries({ factura: { series: "", nextNumber: "1" } }))).toEqual([{ field: "series.factura.series", rule: "required" }]);
});

test("writes a series in capitals", () => {
  const parsed = parseFiscalProfile(withSeries({ boleta: { series: " b0a1 ", nextNumber: "5" } }));
  expect(parsed.success && parsed.data.series.boleta.series).toBe("B0A1");
});

test("rejects an establishment code that is not 4 digits", () => {
  for (const establishmentCode of ["000", "00000", "00a0"]) expect(issuesOf(withIssuer({ establishmentCode }))).toEqual([{ field: "issuer.establishmentCode", rule: "format" }]);
  expect(issuesOf(withIssuer({ establishmentCode: "" }))).toEqual([{ field: "issuer.establishmentCode", rule: "required" }]);
});

test("rejects a next number below 1, above 99 999 999 or that is not an integer", () => {
  for (const nextNumber of ["0", "-1", "1.5", "abc", "100000000"]) expect(issuesOf(withSeries({ boleta: { series: "B001", nextNumber } }))).toEqual([{ field: "series.boleta.nextNumber", rule: "format" }]);
  expect(issuesOf(withSeries({ factura: { series: "F001", nextNumber: "" } }))).toEqual([{ field: "series.factura.nextNumber", rule: "required" }]);
  const parsed = parseFiscalProfile(withSeries({ boleta: { series: "B001", nextNumber: "99999999" } }));
  expect(parsed.success && parsed.data.series.boleta.nextNumber).toBe(99_999_999);
});

test("refuses a next number at or below the last number used in that series", () => {
  expect(checkNextNumber(100, 125)).toEqual({ success: false, error: { rule: "not_above_last_used", lastUsed: 125, message: expect.any(String) } });
  expect(checkNextNumber(125, 125).success).toBe(false);
  expect(checkNextNumber(126, 125).success).toBe(true);
});

test("accepts any next number for a series never used", () => {
  expect(checkNextNumber(1, null).success).toBe(true);
});
