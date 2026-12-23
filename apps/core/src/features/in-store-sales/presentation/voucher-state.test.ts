// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import { prefilled, rememberedVoucherKind, rememberVoucherKind, voucherKindOf } from "@core/src/features/in-store-sales/presentation/voucher-state";

afterEach(() => window.localStorage.clear());

test("factura is not remembered", () => {
  expect(voucherKindOf(null, "all", rememberedVoucherKind())).toBe("sales_note");
  rememberVoucherKind("consumer");
  rememberVoucherKind("business");
  expect(rememberedVoucherKind()).toBe("consumer");
  expect(voucherKindOf(null, "all", rememberedVoucherKind())).toBe("consumer");
  // What the business can no longer issue is not proposed.
  expect(voucherKindOf(null, "sales_note_only", rememberedVoucherKind())).toBe("sales_note");
  expect(voucherKindOf(null, "unavailable", rememberedVoucherKind())).toBe("none");
});

test("the fields start with the billing data that matches the voucher", () => {
  const picked = { kind: "picked" as const, customerId: "c", name: "Carla", phone: "+51999", document: { type: "national_id" as const, number: "45678912" },
    lastBilling: { documentType: "tax_id" as const, number: "20601234567", name: "Kira SAC", address: null } };
  expect(prefilled(picked).business).toEqual({ taxId: "20601234567", legalName: "Kira SAC", address: "" });
  expect(prefilled(picked).consumer).toEqual({ documentType: "national_id", documentNumber: "45678912", name: "Carla" });
  expect(prefilled({ kind: "none" }).consumer).toEqual({ documentType: "national_id", documentNumber: "", name: "" });
});
