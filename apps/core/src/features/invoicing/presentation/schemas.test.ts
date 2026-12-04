import { expect, test } from "vitest";
import { fiscalProfileFormSchema, fiscalProfileResponseSchema, saveFiscalProfileRequestSchema, toFiscalProfileResponse, toSaveRequest } from "@core/src/features/invoicing/presentation/schemas";

const view = { issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } }, tokenSaved: true as const };

test("the fiscal profile response schema has no token field", () => {
  const response = toFiscalProfileResponse(view as never);
  expect(fiscalProfileResponseSchema.parse(response).profile).toEqual(view);
  expect(JSON.stringify(Object.keys(fiscalProfileResponseSchema.shape.profile.unwrap().shape))).not.toMatch(/token(?!Saved)/i);
  // A token (clear or sealed) that reaches the response is refused, not forwarded.
  expect(fiscalProfileResponseSchema.safeParse({ profile: { ...view, token: "secret" } }).success).toBe(false);
  expect(fiscalProfileResponseSchema.safeParse({ profile: { ...view, providerToken: "AQID" } }).success).toBe(false);
  expect(fiscalProfileResponseSchema.parse({ profile: null }).profile).toBeNull();
});

test("the save request keeps or replaces the token and refuses anything else", () => {
  const base = { issuer: { ...view.issuer, tradeName: "" }, series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } } };
  expect(saveFiscalProfileRequestSchema.safeParse({ ...base, token: { kind: "keep" } }).success).toBe(true);
  expect(saveFiscalProfileRequestSchema.safeParse({ ...base, token: { kind: "replace", value: "abc" } }).success).toBe(true);
  expect(saveFiscalProfileRequestSchema.safeParse({ ...base, token: { kind: "replace" } }).success).toBe(false);
  expect(saveFiscalProfileRequestSchema.safeParse({ ...base, token: { kind: "keep" }, extra: 1 }).success).toBe(false);
});

test("the form requires a token only when none is saved, and an opened empty field keeps the saved one", () => {
  const values = { issuer: { ...view.issuer, tradeName: "" }, series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } }, token: "" };
  expect(fiscalProfileFormSchema(true).safeParse(values).error?.issues.map((issue) => `${issue.path.join(".")}:${issue.message}`)).toEqual(["token:required"]);
  expect(fiscalProfileFormSchema(false).safeParse(values).success).toBe(true);
  expect(toSaveRequest(values, { tokenSaved: true }).token).toEqual({ kind: "keep" });
  expect(toSaveRequest({ ...values, token: " abc " }, { tokenSaved: true }).token).toEqual({ kind: "replace", value: " abc " });
  expect(toSaveRequest(values, { tokenSaved: false }).token).toEqual({ kind: "replace", value: "" });
});
