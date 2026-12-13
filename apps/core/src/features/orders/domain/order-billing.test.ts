import { describe, expect, it } from "vitest";
import { checkOrderBilling, type BillingInput } from "@shared/orders-billing";

const input = (patch: Partial<BillingInput> = {}): BillingInput => ({ documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "", ...patch });
const issuesOf = (result: ReturnType<typeof checkOrderBilling>) => result.success ? [] : result.error.issues;

describe("checkOrderBilling", () => {
  it("keeps no billing data when every field is empty", () => {
    expect(checkOrderBilling(input({ number: " ", name: "", address: "" }))).toEqual({ success: true, data: null });
  });

  it("keeps a RUC with its name and fiscal address, trimmed", () => {
    expect(checkOrderBilling(input({ name: " Comercial Kira S.A.C. ", address: " Av. Benavides 1555, Miraflores, Lima " }))).toEqual({ success: true,
      data: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Benavides 1555, Miraflores, Lima" } });
  });

  it("asks for the name when only the number is typed, and the reverse", () => {
    expect(issuesOf(checkOrderBilling(input({ name: "" })))).toEqual([{ field: "name", rule: "required" }]);
    expect(issuesOf(checkOrderBilling(input({ number: "" })))).toEqual([{ field: "number", rule: "required" }]);
    expect(issuesOf(checkOrderBilling(input({ number: "", name: "", address: "Av. Lima 1" })))).toEqual([{ field: "number", rule: "required" }, { field: "name", rule: "required" }]);
  });

  it("checks the number's format per document", () => {
    expect(issuesOf(checkOrderBilling(input({ documentType: "national_id", number: "1234" })))).toEqual([{ field: "number", rule: "format" }]);
    expect(checkOrderBilling(input({ documentType: "national_id", number: "45678912" })).success).toBe(true);
    expect(issuesOf(checkOrderBilling(input({ number: "30601234567" })))).toEqual([{ field: "number", rule: "format" }]);
    expect(checkOrderBilling(input({ documentType: "passport", number: "A1234567890B" })).success).toBe(true);
    expect(issuesOf(checkOrderBilling(input({ documentType: "foreign_id", number: "A1234567890BC" })))).toEqual([{ field: "number", rule: "format" }]);
  });
});
