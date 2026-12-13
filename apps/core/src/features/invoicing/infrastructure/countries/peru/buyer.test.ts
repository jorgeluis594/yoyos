import { describe, expect, test } from "vitest";
import { parseReceiptBuyer } from "@core/src/features/invoicing/infrastructure/countries/peru/buyer";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const issuesOf = (result: ReturnType<typeof parseReceiptBuyer>) => result.success ? [] : result.error.issues;

describe("parseReceiptBuyer", () => {
  test("an empty document and name issue a boleta to Clientes Varios", () => {
    expect(parseReceiptBuyer("consumer", money(89), { documentType: "national_id", documentNumber: " ", name: "" })).toEqual({ success: true, data: { kind: "anonymous" } });
    expect(parseReceiptBuyer("consumer", money(89), undefined)).toEqual({ success: true, data: { kind: "anonymous" } });
  });
  test("a boleta with only a document or only a name is incomplete", () => {
    expect(issuesOf(parseReceiptBuyer("consumer", money(89), { documentType: "national_id", documentNumber: "45678912", name: "" }))).toEqual([{ field: "name", rule: "incomplete" }]);
    expect(issuesOf(parseReceiptBuyer("consumer", money(89), { documentType: "national_id", documentNumber: "", name: "Rosa" }))).toEqual([{ field: "documentNumber", rule: "incomplete" }]);
  });
  test("a boleta of S/ 700.00 without document is accepted and one of S/ 700.01 requires the buyer", () => {
    expect(parseReceiptBuyer("consumer", money(700), {}).success).toBe(true);
    expect(issuesOf(parseReceiptBuyer("consumer", money(700.01), {})).map((issue) => issue.rule)).toEqual(["buyer_required", "buyer_required"]);
  });
  test("accepts a person with a DNI of 8 digits", () => {
    expect(parseReceiptBuyer("consumer", money(89), { documentType: "national_id", documentNumber: "45678912", name: " Rosa Quispe " }))
      .toEqual({ success: true, data: { kind: "person", document: { type: "national_id", number: "45678912" }, name: "Rosa Quispe" } });
  });
  test("rejects a DNI that is not 8 digits", () => {
    expect(issuesOf(parseReceiptBuyer("consumer", money(89), { documentType: "national_id", documentNumber: "4567891", name: "Rosa" }))).toEqual([{ field: "documentNumber", rule: "format" }]);
    expect(issuesOf(parseReceiptBuyer("consumer", money(89), { documentType: "national_id", documentNumber: "4567891A", name: "Rosa" }))).toEqual([{ field: "documentNumber", rule: "format" }]);
  });
  test("rejects a passport or foreign id longer than 12 letters or digits", () => {
    for (const documentType of ["passport", "foreign_id"]) {
      expect(parseReceiptBuyer("consumer", money(89), { documentType, documentNumber: "A1234567890B", name: "Rosa" }).success).toBe(true);
      expect(issuesOf(parseReceiptBuyer("consumer", money(89), { documentType, documentNumber: "A1234567890BC", name: "Rosa" }))).toEqual([{ field: "documentNumber", rule: "format" }]);
    }
  });
  test("a factura requires an 11-digit RUC starting with 1 or 2 and a razón social", () => {
    expect(parseReceiptBuyer("business", money(89), { taxId: "20601234567", legalName: "Bodega Rosita S.A.C." }).success).toBe(true);
    expect(issuesOf(parseReceiptBuyer("business", money(89), { taxId: "30601234567", legalName: "X" }))).toEqual([{ field: "taxId", rule: "format" }]);
    expect(issuesOf(parseReceiptBuyer("business", money(89), { taxId: "", legalName: "" }))).toEqual([{ field: "taxId", rule: "required" }, { field: "legalName", rule: "required" }]);
  });
  test("a factura accepts an empty address", () => {
    expect(parseReceiptBuyer("business", money(89), { taxId: "10601234567", legalName: "Rosa", address: "  " }))
      .toEqual({ success: true, data: { kind: "business", taxId: "10601234567", legalName: "Rosa", address: null } });
  });
});
