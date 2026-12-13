import { expect, test } from "vitest";
import type { BuyerPaymentMethod } from "@core/src/features/companies/domain/payment-method";
import { paymentMethodNames } from "@core/src/features/catalog/domain/payment-method-names";

const named = (name: string, kind: "wallet" | "transfer"): BuyerPaymentMethod => kind === "wallet"
  ? { id: name as never, name: name as never, method: "digital_wallet", provider: "Yape", holder: "Ana", imageUrl: "https://cdn.example/qr" }
  : { id: name as never, name: name as never, method: "bank_transfer", bank: "BCP", holder: "Ana", accountNumber: "00123", cci: null, imageUrl: null };

test("lists the public store line with every offered method name in order", () => {
  const methods = [named("Interbank", "transfer"), named("Yape Rosa", "wallet"), named("BCP", "transfer"), named("Yape Carla", "wallet")];
  expect(paymentMethodNames(methods)).toEqual(["Interbank", "Yape Rosa", "BCP", "Yape Carla"]);
});

test("returns no names when the store offers no method", () => {
  expect(paymentMethodNames([])).toEqual([]);
});
