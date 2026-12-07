import { expect, test } from "vitest";
import { findUniquePair, hasCounterpart, isCandidate, type EligibleReport, type WalletPaymentCandidate, type WalletPaymentId } from "@core/src/features/orders/domain/wallet-match";
import type { OrderId, PaymentId } from "@core/src/features/orders/domain/order";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-12-07T10:43:00Z");
const report = (n: number, overrides: Partial<EligibleReport> = {}): EligibleReport => ({ orderId: id(100 + n) as OrderId, paymentId: id(200 + n) as PaymentId,
  orderCreatedAt: new Date("2026-12-07T10:30:00Z"), total: { amount: 25, currency: "PEN" }, ...overrides });
const payment = (n: number, overrides: Partial<WalletPaymentCandidate> = {}): WalletPaymentCandidate => ({ id: id(300 + n) as WalletPaymentId, provider: "yape",
  amount: { amount: 25, currency: "PEN" }, occurredAt: new Date("2026-12-07T10:42:00Z"), ...overrides });

test("a read payment of the same amount after the order and within the hour is a candidate", () => {
  expect(isCandidate(payment(1), report(1), now)).toBe(true);
});

test("a read payment one cent different is not a candidate", () => {
  expect(isCandidate(payment(1, { amount: { amount: 25.01, currency: "PEN" } }), report(1), now)).toBe(false);
  expect(isCandidate(payment(1, { amount: { amount: 24.99, currency: "PEN" } }), report(1), now)).toBe(false);
});

test("a read payment older than one hour is not a candidate", () => {
  const old = payment(1, { occurredAt: new Date("2026-12-07T09:42:59Z") });
  expect(isCandidate(old, report(1, { orderCreatedAt: new Date("2026-12-07T09:00:00Z") }), now)).toBe(false);
  expect(isCandidate(payment(1, { occurredAt: new Date("2026-12-07T09:43:00Z") }), report(1, { orderCreatedAt: new Date("2026-12-07T09:00:00Z") }), now)).toBe(true);
});

test("a read payment received before the order was created is not a candidate", () => {
  expect(isCandidate(payment(1, { occurredAt: new Date("2026-12-07T10:20:00Z") }), report(1, { orderCreatedAt: new Date("2026-12-07T10:25:00Z") }), now)).toBe(false);
});

test("a read payment in another currency is not a candidate", () => {
  expect(isCandidate(payment(1, { amount: { amount: 25, currency: "USD" } }), report(1), now)).toBe(false);
});

test("one report and one read payment form a unique pair", () => {
  expect(findUniquePair({ kind: "report", orderId: report(1).orderId, paymentId: report(1).paymentId }, [report(1)], [payment(1)], now))
    .toEqual({ report: report(1), payment: payment(1) });
});

test("two reports with the same single candidate form no pair", () => {
  const reports = [report(1), report(2)];
  expect(findUniquePair({ kind: "report", orderId: report(1).orderId, paymentId: report(1).paymentId }, reports, [payment(1)], now)).toBeNull();
  expect(findUniquePair({ kind: "wallet_payment", walletPaymentId: payment(1).id }, reports, [payment(1)], now)).toBeNull();
});

test("one report with two candidates forms no pair", () => {
  const payments = [payment(1), payment(2)];
  expect(findUniquePair({ kind: "report", orderId: report(1).orderId, paymentId: report(1).paymentId }, [report(1)], payments, now)).toBeNull();
  expect(findUniquePair({ kind: "wallet_payment", walletPaymentId: payment(2).id }, [report(1)], payments, now)).toBeNull();
});

test("a read payment arriving for a report that had no candidate forms a unique pair", () => {
  const seed = { kind: "wallet_payment", walletPaymentId: payment(1).id } as const;
  expect(hasCounterpart(seed, [report(1)], [payment(1)], now)).toBe(true);
  expect(findUniquePair(seed, [report(1)], [payment(1)], now)).toEqual({ report: report(1), payment: payment(1) });
});

test("the pair is the same whichever of report or read payment is the seed", () => {
  const byReport = findUniquePair({ kind: "report", orderId: report(1).orderId, paymentId: report(1).paymentId }, [report(1)], [payment(1)], now);
  const byPayment = findUniquePair({ kind: "wallet_payment", walletPaymentId: payment(1).id }, [report(1)], [payment(1)], now);
  expect(byReport).toEqual(byPayment);
  expect(byReport).not.toBeNull();
});

test("a seed without any counterpart has none and forms no pair", () => {
  const seed = { kind: "report", orderId: report(1).orderId, paymentId: report(1).paymentId } as const;
  expect(hasCounterpart(seed, [report(1)], [payment(1, { amount: { amount: 30, currency: "PEN" } })], now)).toBe(false);
  expect(findUniquePair(seed, [report(1)], [], now)).toBeNull();
});
