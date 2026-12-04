import { createInstance } from "i18next";
import { describe, expect, test } from "vitest";
import resources from "@core/app/locales";
import { receiptLockLabelOf } from "@core/src/features/invoicing/presentation/receipt-lock-label";
import { receiptCancelParts, receiptCancelText, receiptSaveConfirmText } from "@core/src/features/orders/presentation/receipt-lock-text";
import type { ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";

const i18n = createInstance();
await i18n.init({ lng: "es", resources });
const t = i18n.t.bind(i18n);

const attempt = (status: "pending" | "unconfirmed" | "issued" | "rejected", receiptKind: "consumer" | "business" = "consumer"): ReceiptCardJson => ({
  kind: "attempt", blocking: null, canIssueAgain: false,
  receipt: { id: "r1", receiptKind, series: receiptKind === "consumer" ? "B001" : "F001", number: 124, status, issuedAt: null, buyer: { kind: "anonymous" },
    totals: { taxable: 7542, tax: 1358, total: 8900 }, taxAuthority: null, rejection: null, checksStopped: false },
});

describe("receipt lock label", () => {
  test("there is no label while the order has no lock", () => {
    expect(receiptLockLabelOf(null, attempt("issued"))).toBeNull();
  });

  test("names the live document by its type and number", () => {
    expect(receiptLockLabelOf({ status: "issued" }, attempt("issued"))).toEqual({ status: "issued", document: { type: "consumer", number: "B001-124" } });
    expect(receiptLockLabelOf({ status: "in_doubt" }, attempt("unconfirmed", "business"))).toEqual({ status: "in_doubt", document: { type: "business", number: "F001-124" } });
  });

  test("a lock whose card is unreadable or rejected keeps only its state", () => {
    expect(receiptLockLabelOf({ status: "issued" }, null)).toEqual({ status: "issued", document: null });
    expect(receiptLockLabelOf({ status: "issued" }, attempt("rejected"))).toEqual({ status: "issued", document: null });
  });

  test("the cancel line carries the document and follows the state", () => {
    const issued = receiptLockLabelOf({ status: "issued" }, attempt("issued"));
    expect(receiptCancelText(t, issued)).toBe("Este pedido tiene la boleta\u00a0B001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla.");
    expect(receiptCancelParts(t, issued)).toEqual({ before: "Este pedido tiene la boleta\u00a0", number: "B001-124", after: ". Cancelarlo no la anula. Escríbenos si necesitas anularla." });
    const doubt = receiptLockLabelOf({ status: "in_doubt" }, attempt("unconfirmed"));
    expect(receiptCancelText(t, doubt)).toBe("Este pedido tiene la boleta\u00a0B001-124 sin confirmar. Cancelarlo no la anula. Si se emitió, escríbenos para anularla.");
    expect(receiptCancelParts(t, null)).toEqual({ before: "Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla.", number: null, after: "" });
  });

  test("the save confirmation names the document, or says boleta o factura when the number is not known", () => {
    expect(receiptSaveConfirmText(t, receiptLockLabelOf({ status: "issued" }, attempt("issued")))).toEqual({
      lead: "Este pedido ya tiene la boleta", number: "B001-124", body: "Si guardas los cambios, la boleta no cambia." });
    expect(receiptSaveConfirmText(t, receiptLockLabelOf({ status: "issued" }, attempt("issued", "business")))).toMatchObject({ lead: "Este pedido ya tiene la factura", number: "F001-124" });
    expect(receiptSaveConfirmText(t, receiptLockLabelOf({ status: "in_doubt" }, null))).toEqual({
      lead: "Este pedido ya tiene boleta o factura", number: null, body: "Si guardas los cambios, la boleta o factura no cambia." });
  });
});
