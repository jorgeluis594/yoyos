import { expect, test } from "vitest";
import { toOrderPaymentMethodsJson } from "@core/src/features/orders/presentation/order-payment-methods-json";
import type { PaymentId } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("lists each confirmed or voided payment with its kind and method name", () => {
  const json = toOrderPaymentMethodsJson([
    { paymentId: id(1) as PaymentId, kind: "bank_transfer", paymentMethod: { id: id(10) as PaymentMethodId, name: "Interbank" } },
    { paymentId: id(2) as PaymentId, kind: "cash", paymentMethod: { id: id(11) as PaymentMethodId, name: "Efectivo" } },
    { paymentId: id(3) as PaymentId, kind: "digital_wallet", paymentMethod: null }]);
  expect(json).toEqual({ payments: [
    { paymentId: id(1), kind: "bank_transfer", paymentMethod: { id: id(10), name: "Interbank" } },
    { paymentId: id(2), kind: "cash", paymentMethod: { id: id(11), name: "Efectivo" } },
    { paymentId: id(3), kind: "digital_wallet", paymentMethod: null }] });
});
