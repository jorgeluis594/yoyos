import { expect, test } from "vitest";
import { choiceKey, choiceOptions, choiceRequestFields, presetChoice, type PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

const image = { id: "00000000-0000-4000-8000-0000000000f1", url: "https://cdn.example/qr.png" };
const wallet = (n: number, name: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, version: 1, kind: "digital_wallet" as const, name, visibleToBuyers: true, provider: "Yape", walletProvider: "yape" as const, holder: "Rosa", image });
const cash = { id: "00000000-0000-4000-8000-000000000009", version: 1, kind: "cash" as const, name: "Efectivo" };

test("offers the methods in list order, the catalog when the loaded list is empty, and nothing while it is unknown", () => {
  const ready: PaymentMethodsState = { kind: "ready", methods: [cash, wallet(1, "Yape Rosa")] };
  expect(choiceOptions(ready, "Transferencia bancaria")?.map(option => option.label)).toEqual(["Efectivo", "Yape Rosa"]);
  expect(choiceOptions({ kind: "ready", methods: [] }, "Transferencia bancaria")?.map(option => option.label)).toEqual(["Yape", "Plin", "Transferencia bancaria"]);
  expect(choiceOptions({ kind: "loading" }, "x")).toBeNull();
  expect(choiceOptions({ kind: "unavailable", retry: () => undefined }, "x")).toBeNull();
});

test("presets by the shared rule and never an unknown list", () => {
  const ready: PaymentMethodsState = { kind: "ready", methods: [cash, wallet(1, "Yape Rosa")] };
  expect(presetChoice(ready, { kind: "record" })).toEqual({ paymentMethodId: cash.id });
  expect(presetChoice(ready, { kind: "approve", noticeProvider: "yape" })).toEqual({ paymentMethodId: wallet(1, "").id });
  expect(presetChoice({ kind: "ready", methods: [cash] }, { kind: "approve", noticeProvider: null })).toBeNull();
  expect(presetChoice({ kind: "loading" }, { kind: "record" })).toBeNull();
});

test("builds the request fields of a listed or a catalog choice", () => {
  expect(choiceRequestFields({ paymentMethodId: cash.id })).toEqual({ paymentMethodId: cash.id });
  expect(choiceRequestFields({ method: "digital_wallet", walletProvider: "plin" })).toEqual({ method: "digital_wallet", walletProvider: "plin" });
  expect(choiceRequestFields({ method: "bank_transfer" })).toEqual({ method: "bank_transfer" });
  expect(choiceKey({ method: "bank_transfer" })).toBe("bank_transfer");
});
