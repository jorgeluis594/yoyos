import { expect, test } from "vitest";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import { listedMethodIds, resolvePaymentChoices } from "@core/src/features/orders/application/resolve-payment-choices";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as PaymentMethodId;
const interbank: PaymentMethodSnapshotSource = { id: id(1), name: "Interbank", kind: "bank_transfer", bank: "Interbank", holder: "Ana", accountNumber: "0012", cci: null };
const yape: PaymentMethodSnapshotSource = { id: id(2), name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa", walletProvider: "yape" };
const efectivo: PaymentMethodSnapshotSource = { id: id(3), name: "Efectivo", kind: "cash" };
const methods = new Map([interbank, yape, efectivo].map((method) => [method.id, method]));

test("takes the wallet provider of a listed wallet method", () => {
  expect(resolvePaymentChoices([{ kind: "listed", paymentMethodId: id(2) }], methods)).toEqual({ success: true, data: [{ method: "digital_wallet", walletProvider: "yape",
    paymentMethod: { id: id(2), name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa" } }] });
});

test("records cash as the payment kind of a cash method", () => {
  expect(resolvePaymentChoices([{ kind: "listed", paymentMethodId: id(3) }], methods)).toEqual({ success: true,
    data: [{ method: "cash", paymentMethod: { id: id(3), name: "Efectivo", kind: "cash" } }] });
});

test("records a catalog payment without method as today", () => {
  expect(resolvePaymentChoices([{ kind: "catalog", method: "digital_wallet", walletProvider: "yape" }, { kind: "catalog", method: "bank_transfer" }], new Map()))
    .toEqual({ success: true, data: [{ method: "digital_wallet", walletProvider: "yape" }, { method: "bank_transfer" }] });
});

test("refuses a payment whose method is not found and records nothing", () => {
  expect(resolvePaymentChoices([{ kind: "listed", paymentMethodId: id(1) }, { kind: "listed", paymentMethodId: id(9) }], methods))
    .toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND", paymentMethodId: id(9) } });
});

test("lists each listed method once, in order, and none for the catalog", () => {
  expect(listedMethodIds([{ kind: "listed", paymentMethodId: id(2) }, { kind: "catalog", method: "bank_transfer" }, { kind: "listed", paymentMethodId: id(1) },
    { kind: "listed", paymentMethodId: id(2) }])).toEqual([id(2), id(1)]);
});
