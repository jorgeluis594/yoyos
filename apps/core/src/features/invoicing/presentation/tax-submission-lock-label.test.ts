import { createInstance } from "i18next";
import { describe, expect, test } from "vitest";
import resources from "@core/app/locales";
import { taxSubmissionLockLabelOf } from "@core/src/features/invoicing/presentation/tax-submission-lock-label";
import { taxSubmissionCancelParts, saleDocumentSaveConfirmText } from "@core/src/features/orders/presentation/sale-document-text";
import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";

const i18n = createInstance();
await i18n.init({ lng: "es", resources });
const t = i18n.t.bind(i18n);

const attempt = (status: "queued" | "unconfirmed" | "issued" | "rejected", kind: "consumer" | "business" = "consumer"): SaleDocumentCardJson => ({
  kind: "tax_document",
  taxDocument: { id: "r1", kind, series: kind === "consumer" ? "B001" : "F001", number: 124, status, issuedAt: null, buyer: { kind: "anonymous" },
    totals: { taxable: 7542, tax: 1358, total: 8900 }, taxAuthority: null, rejection: null, overdue: false },
});

describe("tax document lock label", () => {
  test("there is no label while the order has no lock", () => {
    expect(taxSubmissionLockLabelOf(null, attempt("issued"))).toBeNull();
  });

  test("names the live document by its type and number", () => {
    expect(taxSubmissionLockLabelOf({ status: "issued" }, attempt("issued"))).toEqual({ status: "issued", document: { type: "consumer", number: "B001-124" } });
    expect(taxSubmissionLockLabelOf({ status: "in_doubt" }, attempt("unconfirmed", "business"))).toEqual({ status: "in_doubt", document: { type: "business", number: "F001-124" } });
  });

  test("a lock whose card is unreadable or rejected keeps only its state", () => {
    expect(taxSubmissionLockLabelOf({ status: "issued" }, null)).toEqual({ status: "issued", document: null });
    expect(taxSubmissionLockLabelOf({ status: "issued" }, attempt("rejected"))).toEqual({ status: "issued", document: null });
  });

  test("the cancel note is the same for every state except rejected", () => {
    const issued = taxSubmissionLockLabelOf({ status: "issued" }, attempt("issued"));
    expect(taxSubmissionCancelParts(t, issued)).toEqual({ before: "Este pedido tiene la boleta\u00a0", number: "B001-124", after: ". Cancelarlo no la anula. Escríbenos si necesitas anularla." });
    // The same text for every live state: the document exists in Yoyos and is sent whatever its state.
    for (const status of ["queued", "unconfirmed"] as const) {
      const waiting = taxSubmissionLockLabelOf({ status: "in_doubt" }, attempt(status));
      expect(taxSubmissionCancelParts(t, waiting)).toEqual(taxSubmissionCancelParts(t, issued));
    }
    expect(taxSubmissionCancelParts(t, null)).toEqual({ before: "Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla.", number: null, after: "" });
  });

  test("the save confirmation names the document, or says boleta o factura when the number is not known", () => {
    expect(saleDocumentSaveConfirmText(t, taxSubmissionLockLabelOf({ status: "issued" }, attempt("issued")))).toEqual({
      lead: "Este pedido ya tiene la boleta", number: "B001-124", body: "Si guardas los cambios, la boleta no cambia." });
    expect(saleDocumentSaveConfirmText(t, taxSubmissionLockLabelOf({ status: "issued" }, attempt("issued", "business")))).toMatchObject({ lead: "Este pedido ya tiene la factura", number: "F001-124" });
    expect(saleDocumentSaveConfirmText(t, taxSubmissionLockLabelOf({ status: "in_doubt" }, null))).toEqual({
      lead: "Este pedido ya tiene boleta o factura", number: null, body: "Si guardas los cambios, la boleta o factura no cambia." });
  });
});
