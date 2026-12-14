import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { listPaymentMethods, type ListPaymentMethodsDependencies } from "@core/src/features/companies/application/list-payment-methods";
import type { CompanyId, ImageId, PaymentMethod, PaymentMethodId, PaymentMethodName } from "@core/src/features/companies/domain/payment-method";

const company = "00000000-0000-4000-8000-000000000001" as CompanyId;
const image = "00000000-0000-4000-8000-000000000009" as ImageId;
const base = { version: 1, name: "Uno" as PaymentMethodName };
const methods: readonly PaymentMethod[] = [
  { ...base, id: "a" as PaymentMethodId, position: 0, kind: "cash" },
  { ...base, id: "b" as PaymentMethodId, position: 1, kind: "digital_wallet", visibleToBuyers: false, provider: "Yape", walletProvider: "yape", holder: "Ana", qrImageId: image },
];
const deps = (changes: Partial<ListPaymentMethodsDependencies> = {}): ListPaymentMethodsDependencies => ({
  listCurrent: async () => ok(methods), resolveImages: async () => ok(new Map([[image, "https://img/1"]])), limit: 20, ...changes });

test("lists the current methods in order, hidden included, with image URLs and the limit", async () => {
  expect(await listPaymentMethods({ companyId: company, userId: "u" }, deps())).toEqual({ success: true, data: { methods, imageUrls: new Map([[image, "https://img/1"]]), limit: 20 } });
});

test("resolves only the images the methods hold", async () => {
  const asked: ImageId[][] = [];
  await listPaymentMethods({ companyId: company, userId: "u" }, deps({ resolveImages: async (ids) => { asked.push([...ids]); return ok(new Map()); } }));
  expect(asked).toEqual([[image]]);
});

test("fails the whole read when the list or the images cannot be read", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
  expect(await listPaymentMethods({ companyId: company, userId: "u" }, deps({ listCurrent: async () => failure }))).toEqual(failure);
  expect(await listPaymentMethods({ companyId: company, userId: "u" }, deps({ resolveImages: async () => failure }))).toEqual(failure);
});
