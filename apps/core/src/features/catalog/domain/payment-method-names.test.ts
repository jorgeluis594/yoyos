import { expect, test } from "vitest";
import type { BuyerPaymentMethod } from "@core/src/features/companies/domain/payment-settings";
import { paymentMethodNames } from "@core/src/features/catalog/domain/payment-method-names";

const bank: BuyerPaymentMethod = { method: "bank_transfer", bank: "BCP", holder: "Ana", accountNumber: "00123", cci: null, imageUrl: null };
const wallet: BuyerPaymentMethod = { method: "digital_wallet", provider: "Yape", holder: "Ana", imageUrl: "https://cdn.example/qr" };

test("lists the wallet first and then the transfer with its bank", () => {
  expect(paymentMethodNames([bank, wallet])).toEqual([{ kind: "wallet", provider: "Yape" }, { kind: "transfer", bank: "BCP" }]);
});

test("returns no names when the store offers no method", () => {
  expect(paymentMethodNames([])).toEqual([]);
});
