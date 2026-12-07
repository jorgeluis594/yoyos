import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { WalletPaymentId } from "@core/src/features/orders/domain/payment";
import { findUniquePair, hasCounterpart, walletMatchWindowMs, type EligibleReport, type MatchSeed, type ReportForMatch, type WalletPaymentCandidate } from "@core/src/features/orders/domain/wallet-match";
import type { RegisterPaymentError } from "@core/src/features/orders/application/register-payment";
import type { ConfirmWalletPaymentError, ConfirmWalletPaymentStep } from "@core/src/features/orders/application/confirm-wallet-payment";

export type { MatchSeed };
export type StockStatus = "deducted" | "waiting" | "partial_waiting" | "deducting" | "not_due";
type Counts = Readonly<{ candidateCount: number; reportCount: number }>;
export type MatchOutcome =
  | (Counts & Readonly<{ kind: "confirmed"; orderId: OrderId; paymentId: PaymentId; walletPaymentId: WalletPaymentId; stockStatus: StockStatus }>)
  | (Counts & Readonly<{ kind: "no_candidate" | "ambiguous" | "not_eligible" | "raced" }>);
/** The confirmation step's own refusals travel inside the transaction (they roll it back); the use case turns the race into `raced`. */
export type MatchWalletPaymentError = RegisterPaymentError | ConfirmWalletPaymentError | Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type MatchWalletPaymentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, MatchWalletPaymentError>>) => Promise<Result<T, MatchWalletPaymentError>>;
  findReportForMatch: (orderId: OrderId, paymentId: PaymentId) => Promise<Result<ReportForMatch | null, MatchWalletPaymentError>>;
  findAvailableWalletPayment: (id: WalletPaymentId, since: Date) => Promise<Result<WalletPaymentCandidate | null, MatchWalletPaymentError>>;
  findAvailableWalletPayments: (amount: Money, since: Date) => Promise<Result<readonly WalletPaymentCandidate[], MatchWalletPaymentError>>;
  findEligibleReports: (total: Money) => Promise<Result<readonly EligibleReport[], MatchWalletPaymentError>>;
  confirm: ConfirmWalletPaymentStep;
  clock: () => Date;
}>;

const none: Counts = { candidateCount: 0, reportCount: 0 };

/**
 * Looks for the unique pair the seed belongs to and confirms it with the system actor, all in one transaction of the company.
 * The reads before the lock are hints: the confirmation step locks the order and checks everything again, so a lost race ends as `raced`.
 */
export async function matchWalletPayment(seed: MatchSeed, access: Readonly<{ companyId: CompanyId }>,
  deps: MatchWalletPaymentDependencies): Promise<Result<MatchOutcome, MatchWalletPaymentError>> {
  const result = await deps.transaction(access.companyId, async (): Promise<Result<MatchOutcome, MatchWalletPaymentError>> => {
    const now = deps.clock();
    const since = new Date(now.getTime() - walletMatchWindowMs);
    let reports: readonly EligibleReport[];
    let payments: readonly WalletPaymentCandidate[];
    if (seed.kind === "report") {
      const found = await deps.findReportForMatch(seed.orderId, seed.paymentId);
      if (!found.success) return found;
      if (!found.data?.eligible) return ok({ kind: "not_eligible", ...none });
      const loaded = await deps.findAvailableWalletPayments(found.data.report.total, since);
      if (!loaded.success) return loaded;
      if (!loaded.data.length) return ok({ kind: "no_candidate", ...none });
      const competing = await deps.findEligibleReports(found.data.report.total);
      if (!competing.success) return competing;
      reports = competing.data.some((item) => item.paymentId === seed.paymentId) ? competing.data : [...competing.data, found.data.report];
      payments = loaded.data;
    } else {
      const found = await deps.findAvailableWalletPayment(seed.walletPaymentId, since);
      if (!found.success) return found;
      if (!found.data) return ok({ kind: "not_eligible", ...none });
      const [competing, others] = [await deps.findEligibleReports(found.data.amount), await deps.findAvailableWalletPayments(found.data.amount, since)];
      if (!competing.success) return competing;
      if (!others.success) return others;
      reports = competing.data;
      payments = others.data.some((item) => item.id === seed.walletPaymentId) ? others.data : [...others.data, found.data];
    }
    const counts: Counts = { candidateCount: payments.length, reportCount: reports.length };
    const pair = findUniquePair(seed, reports, payments, now);
    if (!pair) return ok({ kind: hasCounterpart(seed, reports, payments, now) ? "ambiguous" : "no_candidate", ...counts });
    const confirmed = await deps.confirm({ companyId: access.companyId, orderId: pair.report.orderId, paymentId: pair.report.paymentId,
      walletPaymentId: pair.payment.id, actor: { kind: "system" }, mode: "automatic" });
    if (!confirmed.success) return confirmed;
    const { order, stockDue } = confirmed.data;
    const stockStatus: StockStatus = order.stockDeducted ? "deducted" : stockDue?.kind ?? "not_due";
    return ok({ kind: "confirmed", orderId: pair.report.orderId, paymentId: pair.report.paymentId, walletPaymentId: pair.payment.id, stockStatus, ...counts });
  });
  if (!result.success && result.error.code === "WALLET_MATCH_RACED") return ok({ kind: "raced", ...none });
  return result;
}
