import type { Money } from "@shared/money";
import type { WalletProvider } from "@shared/wallet-providers";
import type { OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { WalletPaymentId } from "@core/src/features/orders/domain/payment";

export type { WalletPaymentId };

/** A read payment counts for one hour from the moment the wallet app showed it. */
export const walletMatchWindowMs = 60 * 60 * 1000;

/** An unused read payment as matching sees it: no sender, so matching never decrypts. */
export type WalletPaymentCandidate = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money; occurredAt: Date }>;
/** A buyer report waiting for review on an order that can still be paid. */
export type EligibleReport = Readonly<{ orderId: OrderId; paymentId: PaymentId; orderCreatedAt: Date; total: Money }>;
/** What a lookup of one report answers: the report as matching sees it and whether it can still be confirmed (pending, order not cancelled, nothing confirmed on the order). */
export type ReportForMatch = Readonly<{ report: EligibleReport; eligible: boolean }>;
export type MatchSeed = Readonly<{ kind: "report"; orderId: OrderId; paymentId: PaymentId }> | Readonly<{ kind: "wallet_payment"; walletPaymentId: WalletPaymentId }>;
export type MatchPair = Readonly<{ report: EligibleReport; payment: WalletPaymentCandidate }>;

/** The closed rule: same amount to the cent and currency, read after the order was created and within the last hour. */
export function isCandidate(payment: WalletPaymentCandidate, report: EligibleReport, now: Date): boolean {
  return payment.amount.currency === report.total.currency && payment.amount.amount.toFixed(2) === report.total.amount.toFixed(2) &&
    payment.occurredAt.getTime() > report.orderCreatedAt.getTime() && payment.occurredAt.getTime() >= now.getTime() - walletMatchWindowMs;
}

/**
 * The pair the seed belongs to when it is unique: the report has exactly one candidate and that read payment is a candidate of no other report.
 * The same pair comes out whichever of the two the seed is. `reports` and `payments` hold everything that could compete, the seed included.
 */
export function findUniquePair(seed: MatchSeed, reports: readonly EligibleReport[], payments: readonly WalletPaymentCandidate[], now: Date): MatchPair | null {
  const candidatesOf = (report: EligibleReport) => payments.filter((payment) => isCandidate(payment, report, now));
  const reportsOf = (payment: WalletPaymentCandidate) => reports.filter((report) => isCandidate(payment, report, now));
  const pairOf = (report: EligibleReport | undefined, payment: WalletPaymentCandidate | undefined): MatchPair | null => {
    if (!report || !payment) return null;
    const own = candidatesOf(report);
    const competing = reportsOf(payment);
    return own.length === 1 && competing.length === 1 ? { report, payment } : null;
  };
  if (seed.kind === "report") {
    const report = reports.find((item) => item.paymentId === seed.paymentId);
    return pairOf(report, report ? candidatesOf(report)[0] : undefined);
  }
  const payment = payments.find((item) => item.id === seed.walletPaymentId);
  return pairOf(payment ? reportsOf(payment)[0] : undefined, payment);
}

/** Whether the seed has at least one counterpart; tells "nothing to match" from "ambiguous". */
export function hasCounterpart(seed: MatchSeed, reports: readonly EligibleReport[], payments: readonly WalletPaymentCandidate[], now: Date): boolean {
  if (seed.kind === "report") {
    const report = reports.find((item) => item.paymentId === seed.paymentId);
    return report !== undefined && payments.some((payment) => isCandidate(payment, report, now));
  }
  const payment = payments.find((item) => item.id === seed.walletPaymentId);
  return payment !== undefined && reports.some((report) => isCandidate(payment, report, now));
}
