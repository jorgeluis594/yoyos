import { expect, test } from "vitest";
import { fiscalProfileFormSchema, fiscalProfileResponseSchema, saveFiscalProfileRequestSchema, saveSalesNoteSeriesRequestSchema, settingsActionRequestSchema, toFiscalProfileResponse, toSaveRequest } from "@core/src/features/invoicing/presentation/schemas";

const view = { issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } }, connected: true };

test("the fiscal profile response schema has no token field", () => {
  const response = toFiscalProfileResponse(view as never, { series: "NV01", nextNumber: 1 });
  expect(fiscalProfileResponseSchema.parse(response).profile).toEqual(view);
  expect(response.salesNoteSeries).toEqual({ series: "NV01", nextNumber: 1 });
  expect(JSON.stringify(Object.keys(fiscalProfileResponseSchema.shape.profile.unwrap().shape))).not.toMatch(/token/i);
  // A token (clear or sealed) that reaches the response is refused, not forwarded.
  const salesNoteSeries = { series: "NV01", nextNumber: 1 };
  expect(fiscalProfileResponseSchema.safeParse({ profile: { ...view, token: "secret" }, salesNoteSeries }).success).toBe(false);
  expect(fiscalProfileResponseSchema.safeParse({ profile: { ...view, providerToken: "AQID" }, salesNoteSeries }).success).toBe(false);
  expect(fiscalProfileResponseSchema.parse({ profile: null, salesNoteSeries }).profile).toBeNull();
});

test("the save request carries only the fiscal data and series: a token is refused", () => {
  const base = { intent: "profile", issuer: { ...view.issuer, tradeName: "" }, series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } } };
  expect(saveFiscalProfileRequestSchema.safeParse(base).success).toBe(true);
  expect(saveFiscalProfileRequestSchema.safeParse({ ...base, token: { kind: "keep" } }).success).toBe(false);
  expect(saveFiscalProfileRequestSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
});

test("the form requires the fiscal fields and builds the request from them", () => {
  const values = { issuer: { ...view.issuer, tradeName: "" }, series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } } };
  expect(fiscalProfileFormSchema.safeParse(values).success).toBe(true);
  expect(fiscalProfileFormSchema.safeParse({ ...values, issuer: { ...values.issuer, taxId: " " } }).error?.issues.map((issue) => `${issue.path.join(".")}:${issue.message}`)).toEqual(["issuer.taxId:required"]);
  expect(toSaveRequest(values)).toEqual({ intent: "profile", ...values });
});

test("the settings action tells the profile request from the sales note series request by its intent", () => {
  const series = { intent: "sales_note_series", series: "NV02", nextNumber: "50" };
  expect(saveSalesNoteSeriesRequestSchema.safeParse(series).success).toBe(true);
  expect(settingsActionRequestSchema.safeParse(series).success).toBe(true);
  expect(settingsActionRequestSchema.safeParse({ ...series, issuer: {} }).success).toBe(false);
  expect(settingsActionRequestSchema.safeParse({ series: "NV02", nextNumber: "50" }).success).toBe(false);
});
