import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmWithWalletPaymentSchema, registerWalletPaymentResponseSchema, registerWalletPaymentSchema, walletCandidateSchema, walletCandidatesResponseSchema } from "./wallet-payments.ts";
import { orderAggregateSchema, paymentSchema } from "./orders.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-12-07T15:00:00.000Z";
const valid = { id: id(1), provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Rosa M. Quispe", code: "482", occurredAt: at };

test("registerWalletPaymentSchema accepts a read payment with and without code", () => {
  assert.equal(registerWalletPaymentSchema.safeParse(valid).success, true);
  assert.equal(registerWalletPaymentSchema.safeParse({ ...valid, provider: "plin", code: null }).success, true);
});

test("registerWalletPaymentSchema rejects bad providers, ids, names, codes, dates and extra keys", () => {
  for (const bad of [{ provider: "paypal" }, { id: "x" }, { senderName: "   " }, { senderName: "a".repeat(121) }, { code: "AB-12" }, { code: "1234567890123" },
    { occurredAt: "yesterday" }, { amount: { amount: 25 } }, { extra: true }])
    assert.equal(registerWalletPaymentSchema.safeParse({ ...valid, ...bad }).success, false, JSON.stringify(bad));
});

test("registerWalletPaymentSchema trims the sender name", () => {
  assert.equal(registerWalletPaymentSchema.parse({ ...valid, senderName: "  Rosa  " }).senderName, "Rosa");
});

test("response, candidates and pick schemas", () => {
  for (const status of ["created", "duplicate", "expired"])
    assert.equal(registerWalletPaymentResponseSchema.safeParse({ id: id(1), status, receivedAt: at }).success, true);
  assert.equal(registerWalletPaymentResponseSchema.safeParse({ id: id(1), status: "other", receivedAt: at }).success, false);
  const candidate = { id: id(1), provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Rosa", code: null, occurredAt: at };
  assert.equal(walletCandidateSchema.safeParse(candidate).success, true);
  assert.equal(walletCandidatesResponseSchema.safeParse({ candidates: [candidate] }).success, true);
  assert.equal(walletCandidatesResponseSchema.safeParse({ candidates: [], extra: 1 }).success, false);
  assert.equal(confirmWithWalletPaymentSchema.safeParse({ walletPaymentId: id(1) }).success, true);
  assert.equal(confirmWithWalletPaymentSchema.safeParse({ walletPaymentId: "x" }).success, false);
});

const confirmed = (data) => ({ id: id(2), orderId: id(3), status: "confirmed", amount: { amount: 25, currency: "PEN" }, method: "digital_wallet", walletProvider: "yape", data });
const base = { confirmedAt: at, evidence: { kind: "buyer_report", report: { receiptImageId: id(4), reportedAt: at } } };

test("paymentSchema parses the system actor with a read payment reference and still parses older confirmations", () => {
  const reference = { id: id(5), code: "482", occurredAt: at };
  assert.equal(paymentSchema.safeParse(confirmed({ ...base, confirmedBy: { kind: "system" }, walletPayment: reference })).success, true);
  assert.equal(paymentSchema.safeParse(confirmed({ ...base, confirmedBy: { kind: "seller", userId: "u1" }, walletPayment: { ...reference, code: null } })).success, true);
  assert.equal(paymentSchema.safeParse(confirmed({ ...base, confirmedBy: { kind: "seller", userId: "u1" } })).success, true);
  assert.equal(paymentSchema.safeParse(confirmed({ ...base, confirmedBy: { kind: "legacy" } })).success, true);
  assert.equal(paymentSchema.safeParse(confirmed({ ...base, confirmedBy: { kind: "system" }, walletPayment: { ...reference, id: "x" } })).success, false);
  assert.equal(paymentSchema.safeParse(confirmed({ ...base, confirmedBy: { kind: "robot" } })).success, false);
  assert.equal(typeof orderAggregateSchema.safeParse, "function");
});
