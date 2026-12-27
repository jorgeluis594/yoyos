import { expect, test } from "vitest";
import type { PaymentMethodResponse } from "@shared/contracts/payment-methods";
import { buyersSeeNothing, changeKind, emptyForm, firstErrorField, formOfMethod, move, toCreateRequest, toUpdateRequest, typeInField, validateForm } from "./payment-method-form";

const wallet = { id: "6f0f3f8c-1d44-4c3a-9b57-0a1f2f3a4b5c", version: 2, kind: "digital_wallet", name: "Yape Rosa", visibleToBuyers: true, provider: "Yape",
  walletProvider: "yape", holder: "Rosa Quispe", image: { id: "7f0f3f8c-1d44-4c3a-9b57-0a1f2f3a4b5c", url: "https://images.test/qr.png" } } as const satisfies PaymentMethodResponse;
const cash = { id: "8f0f3f8c-1d44-4c3a-9b57-0a1f2f3a4b5c", version: 1, kind: "cash", name: "Efectivo" } as const satisfies PaymentMethodResponse;
const validQr = { status: "valid", imageId: wallet.image.id, origin: "chosen" } as const;

test("places field errors under each field and focuses the first", () => {
  const empty = emptyForm("digital_wallet", "Efectivo");
  const errors = validateForm(empty, { status: "empty" });
  expect(errors).toEqual({ name: "nameRequired", provider: "providerRequired", holder: "holderRequired", qr: "qrMissing" });
  expect(firstErrorField(errors)).toBe("name");
  const named = typeInField(empty, "name", "Yape Rosa", true);
  expect(firstErrorField(validateForm(named, { status: "empty" }))).toBe("provider");
  expect(validateForm(named, { status: "not_a_qr", imageId: "a" }).qr).toBe("qrInvalid");
  const transfer = changeKind(typeInField(empty, "name", "BCP", true), "bank_transfer", "Efectivo");
  expect(validateForm(transfer, { status: "empty" })).toEqual({ bank: "bankRequired", holder: "holderRequired", accountNumber: "accountRequired" });
  expect(firstErrorField(validateForm(transfer, { status: "empty" }))).toBe("holder");
});

test("copies the provider or bank into Nombre while adding until the seller edits it, and never when editing", () => {
  let form = emptyForm("digital_wallet", "Efectivo");
  form = typeInField(form, "provider", "Yape", true);
  expect(form.name).toBe("Yape");
  form = typeInField(form, "name", "Yape Rosa", true);
  form = typeInField(form, "provider", "Yape Plus", true);
  expect(form.name).toBe("Yape Rosa");
  let transfer = changeKind(emptyForm("digital_wallet", "Efectivo"), "bank_transfer", "Efectivo");
  transfer = typeInField(transfer, "bank", "BCP", true);
  expect(transfer.name).toBe("BCP");
  expect(typeInField(formOfMethod(wallet), "provider", "Plin", false).name).toBe("Yape Rosa");
  expect(typeInField(emptyForm("digital_wallet", "Efectivo"), "provider", "x".repeat(60), true).name).toHaveLength(40);
  expect(emptyForm("cash", "Efectivo").name).toBe("Efectivo");
  expect(changeKind(typeInField(emptyForm("digital_wallet", "Efectivo"), "name", "Mi cuenta", true), "cash", "Efectivo").name).toBe("Mi cuenta");
});

test("builds the requests of each kind with the shared schemas", () => {
  const form = formOfMethod(wallet);
  expect(toCreateRequest(form, validQr, cash.id)).toEqual({ ok: true, request: { id: cash.id, kind: "digital_wallet", name: "Yape Rosa", visibleToBuyers: true,
    provider: "Yape", holder: "Rosa Quispe", phone: null, imageId: wallet.image.id } });
  expect(toUpdateRequest(formOfMethod({ ...wallet, phone: "987 654 321" }), validQr, 2)).toMatchObject({ ok: true, request: { phone: "987 654 321" } });
  expect(toUpdateRequest(form, validQr, 2)).toMatchObject({ ok: true, request: { version: 2 } });
  expect(toCreateRequest(form, { status: "empty" }, cash.id)).toEqual({ ok: false });
  expect(toCreateRequest(formOfMethod(cash), { status: "empty" }, cash.id)).toEqual({ ok: true, request: { id: cash.id, kind: "cash", name: "Efectivo" } });
});

test("moves a method to a position and detects buyers that see nothing", () => {
  expect(move([wallet, cash], cash.id, 0).map((method) => method.id)).toEqual([cash.id, wallet.id]);
  expect(move([wallet, cash], cash.id, 5).map((method) => method.id)).toEqual([wallet.id, cash.id]);
  expect(buyersSeeNothing([])).toBe(false);
  expect(buyersSeeNothing([cash, { ...wallet, visibleToBuyers: false }])).toBe(true);
  expect(buyersSeeNothing([cash])).toBe(true);
  expect(buyersSeeNothing([cash, wallet])).toBe(false);
});
