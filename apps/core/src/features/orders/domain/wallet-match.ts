import type { Money } from "@shared/money";
import type { WalletProvider } from "@shared/wallet-providers";
import type { OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { WalletPaymentId } from "@core/src/features/orders/domain/payment";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { namesMatch, nameWords, type NameMatchRules } from "@core/src/features/orders/domain/name-match";

export type { WalletPaymentId };

/** A read payment counts for one hour from the moment the wallet app showed it. */
export const walletMatchWindowMs = 60 * 60 * 1000;

/** An unused read payment as hints and picks see it: no sender. */
export type WalletPaymentCandidate = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money; occurredAt: Date }>;
/** An unused read payment as matching sees it. The sender is decrypted for matching only; never logged, stored on the order or projected. */
export type NamedWalletPayment = WalletPaymentCandidate & Readonly<{ code: string | null; senderName: string }>;
/** A buyer report waiting for review on an order that can still be paid. */
export type EligibleReport = Readonly<{ orderId: OrderId; paymentId: PaymentId; orderCreatedAt: Date; total: Money }>;
/** What a lookup of one report answers: the report as matching sees it and whether it can still be confirmed (pending, order not cancelled, nothing confirmed on the order). */
export type ReportForMatch = Readonly<{ report: EligibleReport; eligible: boolean }>;
/**
 * A pending report with the order's buyer name and whether it already carries the amount mismatch notice. `waitingForDetails`: it was taken in a chat
 * and its order still lacks the delivery or the buyer name, so its total is not the final one.
 */
export type NamedReport = EligibleReport & Readonly<{ buyerName: string | null; noticed: boolean; waitingForDetails: boolean }>;
export type NamedReportForMatch = Readonly<{ report: NamedReport; eligible: boolean }>;
export type MatchSeed = Readonly<{ kind: "report"; orderId: OrderId; paymentId: PaymentId }> | Readonly<{ kind: "wallet_payment"; walletPaymentId: WalletPaymentId }>;

/** The guards of every match: same currency, read after the order was created and within the last hour. No amount, no name. */
export function withinGuards(payment: Pick<WalletPaymentCandidate, "amount" | "occurredAt">, report: EligibleReport, now: Date): boolean {
  return payment.amount.currency === report.total.currency &&
    payment.occurredAt.getTime() > report.orderCreatedAt.getTime() && payment.occurredAt.getTime() >= now.getTime() - walletMatchWindowMs;
}

const sameAmount = (a: Money, b: Money) => a.currency === b.currency && a.amount.toFixed(2) === b.amount.toFixed(2);

/** Hints, picks and the confirmation's re-check: the guards and the same amount to the cent. */
export function isCandidate(payment: WalletPaymentCandidate, report: EligibleReport, now: Date): boolean {
  return withinGuards(payment, report, now) && sameAmount(payment.amount, report.total);
}

/** The locked order's view of one report: whether it can still get an outcome, and its buyer name and notice. `null` when the order has no such payment. */
export function reportForMatch(order: OrderAggregate, paymentId: PaymentId): NamedReportForMatch | null {
  const payment = order.payments.find((item) => item.id === paymentId);
  if (!payment) return null;
  const report: NamedReport = { orderId: order.id, paymentId, orderCreatedAt: order.createdAt, total: order.total, buyerName: order.buyer?.name ?? null,
    noticed: payment.status === "reported" && payment.data.amountMismatch !== undefined,
    waitingForDetails: payment.status === "reported" && payment.data.capture !== undefined && (!order.delivery || !order.buyer?.name?.trim()) };
  return { report, eligible: payment.status === "reported" && !order.cancelled && !order.payments.some((item) => item.status === "confirmed") };
}

export type ReportClass = "matchable" | "noticed" | "waiting_for_details" | "no_buyer_name" | "single_word_name";
/** What the report alone says, before any payment is read: the notice, missing order details, a missing buyer name or a name that cannot match by design. */
export function classifyReport(report: NamedReport, rules: NameMatchRules): ReportClass {
  if (report.noticed) return "noticed";
  // It gets neither a confirmation nor the notice, and it still competes with other reports, which can only avoid a confirmation.
  if (report.waitingForDetails) return "waiting_for_details";
  if (report.buyerName === null || report.buyerName.trim() === "") return "no_buyer_name";
  return nameWords(report.buyerName, rules).length < 2 ? "single_word_name" : "matchable";
}

/** The payment is inside the guards of the report and its sender matches the buyer's name. */
export function pairs(payment: NamedWalletPayment, report: NamedReport, now: Date, rules: NameMatchRules): boolean {
  return report.buyerName !== null && withinGuards(payment, report, now) && namesMatch(report.buyerName, payment.senderName, rules);
}

export type ReportDecision =
  | Readonly<{ kind: "exact"; payment: NamedWalletPayment }>
  | Readonly<{ kind: "other_amount"; payment: NamedWalletPayment }>
  | Readonly<{ kind: "no_name_match" }>
  | Readonly<{ kind: "ambiguous" }>;

/** What the report's own pairing says: one exact payment, or no exact one and exactly one name-matching payment of another amount. */
export function decideForReport(report: NamedReport, payments: readonly NamedWalletPayment[], now: Date, rules: NameMatchRules): ReportDecision {
  const own = payments.filter((payment) => pairs(payment, report, now, rules));
  const exact = own.filter((payment) => sameAmount(payment.amount, report.total));
  if (exact.length === 1) return { kind: "exact", payment: exact[0] };
  if (exact.length > 1) return { kind: "ambiguous" };
  if (own.length === 1) return { kind: "other_amount", payment: own[0] };
  return { kind: own.length === 0 ? "no_name_match" : "ambiguous" };
}

/**
 * `others` exclude the report itself. A confirmation is blocked by other reports without the notice that pair with the payment and have its amount as total;
 * a notice is blocked by every other report that pairs with the payment at any total, noticed or not.
 */
export function decideWithCompetitors(decision: Extract<ReportDecision, { kind: "exact" | "other_amount" }>, others: readonly NamedReport[], now: Date,
  rules: NameMatchRules): Readonly<{ kind: "confirm" | "notice" | "competing" | "notice_competing" }> {
  const { payment } = decision;
  if (decision.kind === "exact") {
    const competing = others.some((other) => !other.noticed && sameAmount(payment.amount, other.total) && pairs(payment, other, now, rules));
    return { kind: competing ? "competing" : "confirm" };
  }
  return { kind: others.some((other) => pairs(payment, other, now, rules)) ? "notice_competing" : "notice" };
}
