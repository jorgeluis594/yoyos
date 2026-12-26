import { expect, test } from "vitest";
import { chargeReducer, checkRows, initialCharge, newAttempt, rowsFor, withoutRow, withRemainder, type ChargeState, type PaymentRow, type Sent } from "@core/src/features/in-store-sales/presentation/charge-state";

let ids = 0;
const attempt = () => newAttempt(() => `id-${++ids}`);
const total = { amount: 89, currency: "PEN" as const };
const sent: Sent = { total, change: { amount: 11, currency: "PEN" }, voucher: { kind: "none" as const }, customerName: "", voucherOffered: true, at: 0 };
const charging = (): ChargeState => chargeReducer(chargeReducer(initialCharge, { type: "open", attempt: attempt() }), { type: "confirm", sent });
const sale = { orderId: "order", number: 1042, total };

test("a lost answer goes to verification and never to a second charge", () => {
  const verifying = chargeReducer(charging(), { type: "lost" });
  expect(verifying.step).toBe("verifying");
  expect(chargeReducer(verifying, { type: "confirm", sent })).toBe(verifying);
  const unverified = chargeReducer(verifying, { type: "cannot_verify" });
  expect(chargeReducer(unverified, { type: "confirm", sent })).toBe(unverified);
  expect(chargeReducer(chargeReducer(unverified, { type: "check_again" }), { type: "recorded", sale })).toMatchObject({ step: "charged", sale, change: { amount: 11 } });
});

test("the attempt keeps its ids until a sale is recorded", () => {
  const first = charging();
  if (first.step !== "charging") throw new Error("not charging");
  const back = chargeReducer(first, { type: "not_recorded" });
  expect(chargeReducer(back, { type: "open", attempt: attempt() })).toEqual({ step: "selling", attempt: first.attempt });
  const next = chargeReducer(chargeReducer(first, { type: "recorded", sale }), { type: "new_sale_started" });
  expect(next).toEqual(initialCharge);
});

const row = (paymentMethodId: string, amount: string, typed = false, received = ""): PaymentRow => ({ paymentMethodId, amount, received, typed });

test("the last row takes what is left", () => {
  // The card row typed as 50 leaves the untouched cash row with the rest.
  expect(withRemainder([row("cash", "89.00"), row("card", "50", true)], total).map((item) => item.amount)).toEqual(["39.00", "50"]);
  expect(withRemainder([row("cash", "39", true), row("card", "")], total).map((item) => item.amount)).toEqual(["39", "50.00"]);
  const short = [row("cash", "50", true), row("card", "30", true)];
  expect(withRemainder(short, total)).toEqual(short);
  expect(checkRows(short, total, () => false)).toMatchObject({ missing: 9, valid: false });
});

test("a changed total goes to the row nobody typed that had the rest", () => {
  const more = { amount: 119, currency: "PEN" as const };
  const fit = (...rows: PaymentRow[]) => rowsFor({ rows, total }, more).map((item) => item.amount);
  expect(fit(row("cash", "89.00", false, "100"))).toEqual(["119.00"]);
  expect(fit(row("cash", "20", true), row("card", "69.00"))).toEqual(["20", "99.00"]);
  expect(fit(row("cash", "20", true), row("card", "69", true))).toEqual(["20", "69"]);
  // The second was added and left empty: the old total of the first is not completed with it.
  expect(fit(row("cash", "89.00"), row("card", ""))).toEqual(["119.00", ""]);
  const same = [row("cash", "89.00"), row("card", "")];
  expect(rowsFor({ rows: same, total }, total)).toBe(same);
});

test("received below the row's amount is an error", () => {
  const cash = (item: PaymentRow) => item.paymentMethodId === "cash";
  expect(checkRows([row("cash", "39", true, "30")], { amount: 39, currency: "PEN" }, cash)).toMatchObject({ valid: false, rows: [{ shortReceived: true }] });
  expect(checkRows([row("cash", "89", true, "100")], total, cash)).toMatchObject({ valid: true, change: { amount: 11 } });
  expect(checkRows([row("cash", "89", true)], total, cash)).toMatchObject({ valid: true, change: { amount: 0 } });
});

test("a sale with a voucher is issuing until the voucher ends", () => {
  const attempt = newAttempt(() => "id");
  const sent = { total: { amount: 89, currency: "PEN" as const }, change: null, at: 0, voucher: { kind: "sales_note" as const }, customerName: "", voucherOffered: true };
  const sale = { orderId: "id", number: 1, total: sent.total };
  const issuing = chargeReducer({ step: "charging", attempt, sent }, { type: "recorded", sale });
  expect(issuing).toMatchObject({ step: "issuing", attempt, sale });
  expect(chargeReducer(issuing, { type: "new_sale_started" })).toBe(issuing);
  expect(chargeReducer(issuing, { type: "voucher_done", outcome: "failed" })).toMatchObject({ step: "charged", voucher: { kind: "sales_note", outcome: "failed" } });
});

test("removing payments leaves the last one with the whole total again", () => {
  const row = (amount: string, typed: boolean): PaymentRow => ({ paymentMethodId: "cash", amount, received: "", typed });
  const left = withoutRow([row("20", true), row("69.00", false)], 1, total);
  expect(left).toEqual([row("89.00", false)]);
  expect(checkRows(left, total, () => true).valid).toBe(true);
});
