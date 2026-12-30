import assert from "node:assert/strict";
import test from "node:test";
import { chargeReducer, initialCharge, newAttempt } from "./in-store-charge.ts";

let ids = 0;
const attempt = () => newAttempt(() => `id-${++ids}`);
const total = { amount: 89, currency: "PEN" };
const sent = { total, change: { amount: 11, currency: "PEN" }, voucher: { kind: "none" }, customerName: "", voucherOffered: true, at: 0 };
const charging = () => chargeReducer(chargeReducer(initialCharge, { type: "open", attempt: attempt() }), { type: "confirm", sent });
const sale = { orderId: "order", number: 1042, total };

test("a lost answer goes to verification and never to a second charge", () => {
  const verifying = chargeReducer(charging(), { type: "lost" });
  assert.equal(verifying.step, "verifying");
  assert.equal(chargeReducer(verifying, { type: "confirm", sent }), verifying);
  const unverified = chargeReducer(verifying, { type: "cannot_verify" });
  assert.equal(chargeReducer(unverified, { type: "confirm", sent }), unverified);
  const recorded = chargeReducer(chargeReducer(unverified, { type: "check_again" }), { type: "recorded", sale });
  assert.equal(recorded.step, "charged");
  assert.deepEqual([recorded.sale, recorded.change], [sale, sent.change]);
});

test("the attempt keeps its ids until a sale is recorded", () => {
  const first = charging();
  assert.equal(first.step, "charging");
  const back = chargeReducer(first, { type: "not_recorded" });
  assert.deepEqual(chargeReducer(back, { type: "open", attempt: attempt() }), { step: "selling", attempt: first.attempt });
  const next = chargeReducer(chargeReducer(first, { type: "recorded", sale }), { type: "new_sale_started" });
  assert.deepEqual(next, initialCharge);
});

test("a sale with a voucher is issuing until the voucher ends", () => {
  const attempt = newAttempt(() => "id");
  const sent = { total, change: null, at: 0, voucher: { kind: "sales_note" }, customerName: "", voucherOffered: true };
  const sale = { orderId: "id", number: 1, total };
  const issuing = chargeReducer({ step: "charging", attempt, sent }, { type: "recorded", sale });
  assert.deepEqual([issuing.step, issuing.attempt, issuing.sale], ["issuing", attempt, sale]);
  assert.equal(chargeReducer(issuing, { type: "new_sale_started" }), issuing);
  const done = chargeReducer(issuing, { type: "voucher_done", outcome: "failed" });
  assert.deepEqual([done.step, done.voucher], ["charged", { kind: "sales_note", outcome: "failed" }]);
});
