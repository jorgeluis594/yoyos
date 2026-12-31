import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { isChangeNoticeArmed, type ChangeNoticeFacts } from "@core/src/features/orders/domain/change-notice";
import { paymentStandingOf } from "@core/src/features/orders/domain/payment-standing";
import { confirmedPayment, money, paidOrder, reportedPayment } from "@core/src/features/orders/domain/paid-order.fixture";

const hour = (n: number) => new Date(Date.UTC(2026, 9, 1, n));
const facts = (over: Partial<ChangeNoticeFacts> = {}): ChangeNoticeFacts => ({ personLinkAt: null, linkAt: null, reviewedAt: null, noticedAt: null, ...over });

describe("isChangeNoticeArmed", () => {
  test("the first addition after a payment arms the notice without any link taken", () => {
    const paid = paidOrder({ payments: [confirmedPayment(95, hour(10))] });
    expect(isChangeNoticeArmed(paid, facts())).toBe(true);
    expect(isChangeNoticeArmed(paid, facts({ noticedAt: hour(11) }))).toBe(false);
    expect(isChangeNoticeArmed(paid, facts({ noticedAt: hour(9) }))).toBe(true);
    expect(isChangeNoticeArmed(paid, facts({ noticedAt: hour(11), reviewedAt: hour(12) }))).toBe(true);
    expect(isChangeNoticeArmed(paidOrder({ payments: [reportedPayment(hour(12))] }), facts({ noticedAt: hour(11) }))).toBe(true);
    expect(isChangeNoticeArmed(paidOrder({ checkoutConfirmedAt: hour(12) }), facts({ noticedAt: hour(11) }))).toBe(true);
  });

  test("a link sent by Yoyos does not arm the notice again on a paid order", () => {
    const told = facts({ noticedAt: hour(11), linkAt: hour(12) });
    expect(isChangeNoticeArmed(paidOrder({ payments: [confirmedPayment(95, hour(10))] }), told)).toBe(false);
    expect(isChangeNoticeArmed(paidOrder({ payments: [confirmedPayment(95, hour(10))] }), { ...told, personLinkAt: hour(12) })).toBe(true);
    // An order neither confirmed nor paid keeps today's rule: any link counts, and without one nothing is told.
    expect(isChangeNoticeArmed(paidOrder(), told)).toBe(true);
    expect(isChangeNoticeArmed(paidOrder(), facts())).toBe(false);
  });
});

test("the payment standing puts a receipt to review first and counts a rejected payment as none", () => {
  const paid = confirmedPayment(95, hour(10));
  expect(paymentStandingOf(paidOrder({ payments: [paid] }))).toEqual(ok({ kind: "confirmed", paid: money(95), balance: money(25) }));
  expect(paymentStandingOf(paidOrder({ payments: [confirmedPayment(130, hour(10))] }))).toEqual(ok({ kind: "confirmed", paid: money(130), balance: money(0) }));
  expect(paymentStandingOf(paidOrder({ payments: [paid, reportedPayment(hour(11))] }))).toEqual(ok({ kind: "to_review" }));
  const rejected = { ...reportedPayment(hour(9)), status: "rejected" as const, data: { report: reportedPayment(hour(9)).data, rejectedAt: hour(10), rejectedBy: "seller" } };
  expect(paymentStandingOf(paidOrder({ payments: [rejected as never] }))).toEqual(ok({ kind: "none" }));
});
