import { describe, expect, test } from "vitest";
import { taxAuthorityStateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/factpro-state";

describe("taxAuthorityStateOf (v3 tipo_estado)", () => {
  test("01, 03 and 19 are pending, 05 accepted, 09 rejected, 11 and 13 voided", () => {
    const kinds = ["01", "03", "19", "05", "09", "11", "13"].map((code) => {
      const state = taxAuthorityStateOf(code, "texto");
      return state.kind === "answer" ? state.answer.kind : state.kind;
    });
    expect(kinds).toEqual(["pending", "pending", "pending", "accepted", "rejected", "voided", "voided"]);
    expect(taxAuthorityStateOf("09", "Rechazado")).toEqual({ kind: "rejected", description: "Rechazado" });
    expect(taxAuthorityStateOf("05", "Aceptado")).toEqual({ kind: "answer", answer: { kind: "accepted", code: "05", description: "Aceptado" } });
  });
  test("the raw code and text are kept as opaque data", () => {
    expect(taxAuthorityStateOf("13", "Por anular")).toEqual({ kind: "answer", answer: { kind: "voided", code: "13", description: "Por anular" } });
  });
  test("an unknown code is reported with the pending answer to store, code 19", () => {
    expect(taxAuthorityStateOf("77", "?")).toEqual({ kind: "unknown", code: "77", fallback: { kind: "pending", code: "19", description: "?" } });
  });
});
