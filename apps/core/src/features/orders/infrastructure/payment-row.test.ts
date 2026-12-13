import { expect, test } from "vitest";
import { InvalidStoredPaymentError, paymentDataJson, paymentFromRow, paymentMethodColumns, type PaymentRow } from "@core/src/features/orders/infrastructure/payment-row";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const confirmedAt = "2026-12-13T10:00:00.000Z";
const data = { confirmedAt, confirmedBy: { kind: "seller", userId: "seller" }, evidence: { kind: "manual" } };
const row = (changes: Partial<PaymentRow> = {}): PaymentRow => ({ id: id(1), orderId: id(2), status: "confirmed", amount: { toNumber: () => 25 }, currency: "PEN",
  method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false, paymentMethodId: id(3), paymentMethodName: "Yape Rosa",
  data: { ...data, paymentMethod: { kind: "digital_wallet", provider: "Yape", holder: "Rosa Quispe" } }, ...changes });

test("joins the columns and the copied text data into one method on read", () => {
  const payment = paymentFromRow(row());
  expect(payment).toMatchObject({ status: "confirmed", paymentMethod: { id: id(3), name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa Quispe" } });
  expect(paymentFromRow(row({ status: "voided", data: { ...data, paymentMethod: { kind: "cash" }, voidedAt: confirmedAt, voidedBy: "seller" }, method: "cash", walletProvider: null })))
    .toMatchObject({ status: "voided", method: "cash", paymentMethod: { kind: "cash", id: id(3), name: "Yape Rosa" } });
});

test("splits the method into the id and name columns and the text data without them", () => {
  const payment = paymentFromRow(row());
  expect(paymentMethodColumns(payment)).toEqual({ paymentMethodId: id(3), paymentMethodName: "Yape Rosa" });
  expect(paymentDataJson(payment)).toMatchObject({ paymentMethod: { kind: "digital_wallet", provider: "Yape", holder: "Rosa Quispe" } });
  expect(JSON.stringify(paymentDataJson(payment))).not.toContain("Yape Rosa");
  const legacy = paymentFromRow(row({ paymentMethodId: null, paymentMethodName: null, data }));
  expect(paymentMethodColumns(legacy)).toEqual({ paymentMethodId: null, paymentMethodName: null });
  expect(paymentDataJson(legacy)).not.toHaveProperty("paymentMethod");
});

test("refuses a stored payment whose snapshot kind differs from its kind", () => {
  expect(() => paymentFromRow(row({ method: "bank_transfer", walletProvider: null }))).toThrow(InvalidStoredPaymentError);
  expect(() => paymentFromRow(row({ method: "cash", walletProvider: null }))).toThrow(InvalidStoredPaymentError);
});

test("refuses a stored payment that has a method id without a copied name or text data", () => {
  expect(() => paymentFromRow(row({ data }))).toThrow(InvalidStoredPaymentError);
  expect(() => paymentFromRow(row({ paymentMethodName: null }))).toThrow(InvalidStoredPaymentError);
  expect(() => paymentFromRow(row({ paymentMethodId: null }))).toThrow(InvalidStoredPaymentError);
  expect(() => paymentFromRow(row({ paymentMethodId: null, paymentMethodName: null }))).toThrow(InvalidStoredPaymentError);
});
