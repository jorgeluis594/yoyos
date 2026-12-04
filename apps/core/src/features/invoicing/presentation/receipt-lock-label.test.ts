import { createInstance } from "i18next";
import { describe, expect, test } from "vitest";
import resources from "@core/app/locales";
import { receiptLockLabelOf } from "@core/src/features/invoicing/presentation/receipt-lock-label";
import { receiptLockText } from "@core/src/features/orders/presentation/receipt-lock-text";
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

  test("the texts carry the document and the cancel line follows the state", () => {
    const issued = receiptLockLabelOf({ status: "issued" }, attempt("issued"));
    expect(receiptLockText(t, "products", issued)).toBe("Este pedido tiene la boleta B001-124; los productos ya no se pueden cambiar.");
    expect(receiptLockText(t, "delivery", issued)).toBe("Este pedido tiene la boleta B001-124; la entrega solo admite cambios de destinatario y dirección.");
    expect(receiptLockText(t, "cancel", issued)).toBe("Este pedido tiene la boleta B001-124. Cancelarlo no la anula: anúlala en Factpro.");
    const doubt = receiptLockLabelOf({ status: "in_doubt" }, attempt("unconfirmed"));
    expect(receiptLockText(t, "cancel", doubt)).toBe("Este pedido tiene la boleta B001-124 sin confirmar. Cancelarlo no la anula: revísala en Factpro y anúlala si se emitió.");
    expect(receiptLockText(t, "products", null)).toBe("Este pedido tiene boleta o factura; los productos ya no se pueden cambiar.");
  });
});
