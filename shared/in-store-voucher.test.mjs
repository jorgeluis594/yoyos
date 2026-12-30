import assert from "node:assert/strict";
import test from "node:test";
import { offeredKinds, prefilled, voucherKindOf, voucherRequestOf, untouchedVoucher } from "./in-store-voucher.ts";

test("what the business can no longer issue is not proposed", () => {
  assert.equal(voucherKindOf(null, "all", "consumer"), "consumer");
  assert.equal(voucherKindOf(null, "sales_note_only", "consumer"), "sales_note");
  assert.equal(voucherKindOf(null, "unavailable", "consumer"), "none");
  assert.deepEqual(offeredKinds("sales_note_only"), ["sales_note", "none"]);
});

test("the fields start with the billing data that matches the voucher", () => {
  const picked = { kind: "picked", name: "Carla", document: { type: "national_id", number: "45678912" },
    lastBilling: { documentType: "tax_id", number: "20601234567", name: "Kira SAC", address: null } };
  assert.deepEqual(prefilled(picked).business, { taxId: "20601234567", legalName: "Kira SAC", address: "" });
  assert.deepEqual(prefilled(picked).consumer, { documentType: "national_id", documentNumber: "45678912", name: "Carla" });
  assert.deepEqual(prefilled({ kind: "none" }).consumer, { documentType: "national_id", documentNumber: "", name: "" });
  assert.deepEqual(voucherRequestOf("business", untouchedVoucher, picked), { kind: "business", buyer: prefilled(picked).business });
});
