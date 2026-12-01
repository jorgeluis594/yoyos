import { describe, expect, test } from "vitest";
import { sunatStateOf } from "@core/src/features/invoicing/domain/peru/sunat-state";

describe("sunatStateOf", () => {
  test("01, 03 and 19 are pending, 05 accepted, 09 rejected, 11 and 13 voided", () => {
    const kinds = ["01", "03", "19", "05", "09", "11", "13"].map((code) => {
      const state = sunatStateOf(code, "texto");
      return state.kind === "answer" ? state.answer.kind : state.kind;
    });
    expect(kinds).toEqual(["pending", "pending", "pending", "accepted", "rejected", "voided", "voided"]);
    expect(sunatStateOf("09", "Rechazado")).toEqual({ kind: "rejected", description: "Rechazado" });
    expect(sunatStateOf("05", "Aceptado")).toEqual({ kind: "answer", answer: { kind: "accepted", code: "05", description: "Aceptado" } });
  });
  test("an unknown code leaves the receipt unchanged", () => {
    expect(sunatStateOf("77", "?")).toEqual({ kind: "unknown" });
  });
});
