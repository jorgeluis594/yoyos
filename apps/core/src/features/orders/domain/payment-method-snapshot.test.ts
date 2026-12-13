import { expect, test } from "vitest";
import { paymentMethodSnapshot, type PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";

const id = "00000000-0000-4000-8000-000000000001" as PaymentMethodId;

test("takes the wallet provider of a listed wallet method", () => {
  const source: PaymentMethodSnapshotSource = { id, name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa", walletProvider: "yape" };
  expect(paymentMethodSnapshot(source)).toEqual({ method: "digital_wallet", walletProvider: "yape", paymentMethod: { id, name: "Yape Rosa", kind: "digital_wallet", provider: "Yape", holder: "Rosa" } });
  expect(paymentMethodSnapshot({ ...source, provider: "Yape QR", walletProvider: null })).not.toHaveProperty("walletProvider");
});

test("copies a transfer and records cash as its own kind", () => {
  expect(paymentMethodSnapshot({ id, name: "BCP", kind: "bank_transfer", bank: "BCP", holder: "Rosa", accountNumber: "0012", cci: null }))
    .toEqual({ method: "bank_transfer", paymentMethod: { id, name: "BCP", kind: "bank_transfer", bank: "BCP", holder: "Rosa", accountNumber: "0012", cci: null } });
  expect(paymentMethodSnapshot({ id, name: "Efectivo", kind: "cash" })).toEqual({ method: "cash", paymentMethod: { id, name: "Efectivo", kind: "cash" } });
});
