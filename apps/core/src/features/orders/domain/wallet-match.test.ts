import { expect, test } from "vitest";
import { buildPendingOrder, orderStateMachine } from "@core/src/features/orders/domain/order-state-machine";
import { reportPayment, noticeAmountMismatch, type ImageId } from "@core/src/features/orders/domain/payment";
import type { NameMatchRules } from "@core/src/features/orders/domain/name-match";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { classifyReport, decideForReport, decideWithCompetitors, isCandidate, reportForMatch, type NamedReport, type NamedWalletPayment, type WalletPaymentCandidate, type WalletPaymentId } from "@core/src/features/orders/domain/wallet-match";
import type { OrderId, PaymentId, UserId, OrderItemId } from "@core/src/features/orders/domain/order";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-12-07T10:43:00Z");
const rules: NameMatchRules = { particles: new Set(["de", "la"]) };
const report = (n: number, overrides: Partial<NamedReport> = {}): NamedReport => ({ orderId: id(100 + n) as OrderId, paymentId: id(200 + n) as PaymentId,
  orderCreatedAt: new Date("2026-12-07T10:30:00Z"), total: { amount: 25, currency: "PEN" }, buyerName: "Lucía Quispe", noticed: false, waitingForDetails: false, ...overrides });
const named = (n: number, overrides: Partial<NamedWalletPayment> = {}): NamedWalletPayment => ({ ...payment(n), code: null, senderName: "Lucía Quispe Mamani", ...overrides });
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

const other = (amount: number) => ({ amount, currency: "PEN" as const });

test("decides exact when one name-matching payment has the order total", () => {
  expect(decideForReport(report(1), [named(1), named(2, { senderName: "Ana Rojas Paz" })], now, rules)).toEqual({ kind: "exact", payment: named(1) });
});

test("decides other amount when the only name-matching payment has another amount", () => {
  expect(decideForReport(report(1), [named(1, { amount: other(20) })], now, rules)).toEqual({ kind: "other_amount", payment: named(1, { amount: other(20) }) });
});

test("decides ambiguous with two name-matching payments of the order total", () => {
  expect(decideForReport(report(1), [named(1), named(2)], now, rules)).toEqual({ kind: "ambiguous" });
});

test("decides ambiguous with no exact payment and two of other amounts", () => {
  expect(decideForReport(report(1), [named(1, { amount: other(20) }), named(2, { amount: other(30) })], now, rules)).toEqual({ kind: "ambiguous" });
});

test("decides no name match when no payment pairs", () => {
  expect(decideForReport(report(1), [named(1, { senderName: "Ana Rojas Paz" })], now, rules)).toEqual({ kind: "no_name_match" });
});

test("ignores a name-matching payment outside the window, before the order or in another currency", () => {
  const payments = [named(1, { occurredAt: new Date("2026-12-07T09:30:00Z") }), named(2, { occurredAt: new Date("2026-12-07T10:20:00Z") }),
    named(3, { amount: { amount: 25, currency: "USD" } })];
  expect(decideForReport(report(1), payments, now, rules)).toEqual({ kind: "no_name_match" });
});

test("a competitor of the same buyer and total blocks the confirmation", () => {
  const decision = { kind: "exact", payment: named(1) } as const;
  expect(decideWithCompetitors(decision, [report(2)], now, rules)).toEqual({ kind: "competing" });
  expect(decideWithCompetitors(decision, [], now, rules)).toEqual({ kind: "confirm" });
});

test("a competitor with the notice does not block the confirmation", () => {
  expect(decideWithCompetitors({ kind: "exact", payment: named(1) }, [report(2, { noticed: true })], now, rules)).toEqual({ kind: "confirm" });
});

test("a competitor whose order was created after the payment does not compete", () => {
  expect(decideWithCompetitors({ kind: "exact", payment: named(1) }, [report(2, { orderCreatedAt: new Date("2026-12-07T10:42:30Z") })], now, rules)).toEqual({ kind: "confirm" });
});

test("a competitor of another total blocks the notice but not the confirmation", () => {
  const rival = report(2, { total: other(30) });
  expect(decideWithCompetitors({ kind: "exact", payment: named(1) }, [rival], now, rules)).toEqual({ kind: "confirm" });
  expect(decideWithCompetitors({ kind: "other_amount", payment: named(1, { amount: other(20) }) }, [rival], now, rules)).toEqual({ kind: "notice_competing" });
});

test("a competitor with the notice blocks a second notice from the same payment", () => {
  expect(decideWithCompetitors({ kind: "other_amount", payment: named(1, { amount: other(20) }) }, [report(2, { noticed: true })], now, rules)).toEqual({ kind: "notice_competing" });
  expect(decideWithCompetitors({ kind: "other_amount", payment: named(1, { amount: other(20) }) }, [report(2, { buyerName: "Pedro Gómez" })], now, rules)).toEqual({ kind: "notice" });
});

test("classifies the report from its own data", () => {
  expect(classifyReport(report(1), rules)).toBe("matchable");
  expect(classifyReport(report(1, { noticed: true }), rules)).toBe("noticed");
  expect(classifyReport(report(1, { buyerName: null }), rules)).toBe("no_buyer_name");
  expect(classifyReport(report(1, { buyerName: "  " }), rules)).toBe("no_buyer_name");
  expect(classifyReport(report(1, { buyerName: "Rosa de la" }), rules)).toBe("single_word_name");
});

function orderOf(options: { buyer?: string | null; notice?: boolean } = {}) {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1001 as OrderNumber, id: id(101) as OrderId, companyId: id(1) as never, sellerId: "seller-1" as UserId, customer: { kind: "general_public" },
    createdAt: new Date("2026-12-07T10:30:00Z"), items: [{ id: id(401) as OrderItemId, variantId: id(5) as never, productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: { amount: 25, currency: "PEN" } }] });
  if (!built.success) throw new Error("order");
  const reported = reportPayment({ id: id(201) as PaymentId, orderId: built.data.id, currency: "PEN", receiptImageId: id(501) as ImageId, reportedAt: now }, null);
  if (!reported.success || reported.data.status !== "reported") throw new Error("report");
  const noticed = options.notice ? noticeAmountMismatch(reported.data, { provider: "yape", amount: other(20), code: null, occurredAt: now }) : reported;
  if (!noticed.success || noticed.data.status !== "reported") throw new Error("notice");
  const withReport = orderStateMachine.addReportedPayment(built.data, noticed.data);
  if (!withReport.success) throw new Error("add");
  return { ...withReport.data, buyer: options.buyer === undefined || options.buyer === null ? null : { contactId: null, name: options.buyer, phone: "+51987654321" } };
}

test("reportForMatch reads the buyer name, the notice and eligibility from the locked order", () => {
  expect(reportForMatch(orderOf({ buyer: "Lucía Quispe" }), id(201) as PaymentId)).toMatchObject({ eligible: true, report: { buyerName: "Lucía Quispe", noticed: false, total: other(25) } });
  expect(reportForMatch(orderOf({ buyer: null, notice: true }), id(201) as PaymentId)).toMatchObject({ eligible: true, report: { buyerName: null, noticed: true } });
  expect(reportForMatch({ ...orderOf({ buyer: "Lucía Quispe" }), cancelled: true }, id(201) as PaymentId)).toMatchObject({ eligible: false });
  expect(reportForMatch(orderOf(), id(999) as PaymentId)).toBeNull();
});

test("isCandidate keeps the amount rule for hints", () => {
  expect(isCandidate(payment(1), report(1), now)).toBe(true);
  expect(isCandidate(payment(1, { amount: other(20) }), report(1), now)).toBe(false);
});

test("a chat report without delivery or name waits, and another report does not", () => {
  expect(classifyReport(report(1, { waitingForDetails: true }), rules)).toBe("waiting_for_details");
  expect(classifyReport(report(1, { waitingForDetails: true, buyerName: null }), rules)).toBe("waiting_for_details");
  expect(classifyReport(report(1), rules)).toBe("matchable");
  // It still competes, which can only avoid a confirmation.
  expect(decideWithCompetitors({ kind: "exact", payment: named(1) }, [report(2, { waitingForDetails: true })], now, rules)).toEqual({ kind: "competing" });
});
