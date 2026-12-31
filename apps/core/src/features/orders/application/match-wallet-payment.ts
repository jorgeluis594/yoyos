import { err, ok } from "@shared/functional";
import type { Currency } from "@shared/money";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { noticeAmountMismatch, type Payment, type WalletPaymentId } from "@core/src/features/orders/domain/payment";
import { namesMatch, type NameMatchRules } from "@core/src/features/orders/domain/name-match";
import {
  classifyReport, decideForReport, decideWithCompetitors, pairs, reportForMatch, walletMatchWindowMs,
  type MatchSeed, type NamedReport, type NamedReportForMatch, type NamedWalletPayment,
} from "@core/src/features/orders/domain/wallet-match";
import type { RegisterPaymentError } from "@core/src/features/orders/application/register-payment";
import type { ConfirmWalletPaymentError, ConfirmWalletPaymentStep } from "@core/src/features/orders/application/confirm-wallet-payment";

export type { MatchSeed };
export type StockStatus = "deducted" | "waiting" | "partial_waiting" | "deducting" | "not_due";
/** Counts only, never values: read payments, those with the report's total, competing reports and pending reports read. */
type Counts = Readonly<{ paymentCount: number; exactCount: number; competitorCount: number; reportCount: number }>;
export type MatchOutcome = Counts & Readonly<{ orderId: OrderId | null; paymentId: PaymentId | null }> & (
  | Readonly<{ kind: "confirmed"; walletPaymentId: WalletPaymentId; stockStatus: StockStatus; paymentMethodAttached: boolean }>
  | Readonly<{ kind: "amount_mismatch"; walletPaymentId: WalletPaymentId }>
  | Readonly<{ kind: "not_eligible" | "noticed" | "waiting_for_details" | "no_buyer_name" | "single_word_name" | "no_name_rules" | "no_name_match" | "ambiguous" | "competing" | "notice_competing" | "raced" }>);
export type MatchTruncation = Readonly<{ reason: "max_reports" | "budget"; evaluatedCount: number; remainingCount: number }>;
/** A report seed evaluates one report; a read-payment seed evaluates each report it pairs with. */
export type MatchResult = Readonly<{ outcomes: readonly MatchOutcome[]; truncated: boolean; truncation: MatchTruncation | null;
  /** Largest count of pending reports read in the job; the handler warns once above the threshold. */ maxReportCount: number }>;
/** The confirmation step's own refusals travel inside the transaction (they roll it back); the use case turns the race into `raced`. */
export type MatchWalletPaymentError = RegisterPaymentError | ConfirmWalletPaymentError | Readonly<{ code: "INVALID_STORED_DATA" | "WALLET_PAYMENT_KEY_MISSING"; message: string }>;
export type MatchWalletPaymentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, MatchWalletPaymentError>>) => Promise<Result<T, MatchWalletPaymentError>>;
  /** The report with eligibility, buyer name and notice flag. No lock. */
  findReportForMatch: (orderId: OrderId, paymentId: PaymentId) => Promise<Result<NamedReportForMatch | null, MatchWalletPaymentError>>;
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, MatchWalletPaymentError>>;
  /** Unused read payments in `currency`, read after `after` and since `since`, any amount, with the decrypted sender. No lock. */
  findPairablePayments: (filter: Readonly<{ since: Date; after: Date; currency: Currency }>) => Promise<Result<readonly NamedWalletPayment[], MatchWalletPaymentError>>;
  findPairablePayment: (id: WalletPaymentId, since: Date) => Promise<Result<NamedWalletPayment | null, MatchWalletPaymentError>>;
  /** Eligible reports whose order was created before `before`, in `currency`, with buyer name and notice flag. No lock. */
  findEligibleReportsBefore: (before: Date, currency: Currency) => Promise<Result<readonly NamedReport[], MatchWalletPaymentError>>;
  updatePayment: (payment: Payment, companyId: CompanyId, expectedStatus: "reported") => Promise<Result<null, MatchWalletPaymentError>>;
  confirm: ConfirmWalletPaymentStep;
  clock: () => Date;
  /** Initial values, adjustable: 20 reports, 20 000 ms. */
  limits: Readonly<{ seedReports: number; seedBudgetMs: number }>;
}>;

const noCounts: Counts = { paymentCount: 0, exactCount: 0, competitorCount: 0, reportCount: 0 };
const racedError = { code: "WALLET_MATCH_RACED" as const, message: "The report or the read payment changed while matching" };
type Evaluation = Result<MatchOutcome, MatchWalletPaymentError>;

type Context = Readonly<{ companyId: CompanyId; rules: NameMatchRules; deps: MatchWalletPaymentDependencies }>;

/**
 * Evaluates one report in one transaction: the unlocked reads answer what they can, then the order lock, the pure decision and the confirmation or the notice.
 * Everything read before the lock is a hint: the confirmation step checks again, so a lost race ends as `raced`.
 */
async function evaluateReport(orderId: OrderId, paymentId: PaymentId, { companyId, rules, deps }: Context): Promise<Evaluation> {
  const ids = { orderId, paymentId };
  const result = await deps.transaction(companyId, async (): Promise<Evaluation> => {
    const found = await deps.findReportForMatch(orderId, paymentId);
    if (!found.success) return found;
    if (!found.data?.eligible) return ok({ kind: "not_eligible", ...ids, ...noCounts });
    const unlocked = classifyReport(found.data.report, rules);
    if (unlocked !== "matchable") return ok({ kind: unlocked, ...ids, ...noCounts });
    const now = deps.clock();
    const { orderCreatedAt, total } = found.data.report;
    const loaded = await deps.findPairablePayments({ since: new Date(now.getTime() - walletMatchWindowMs), after: orderCreatedAt, currency: total.currency });
    if (!loaded.success) return loaded;
    if (!loaded.data.length) return ok({ kind: "no_name_match", ...ids, ...noCounts });
    const payments = loaded.data;
    const counts: Counts = { ...noCounts, paymentCount: payments.length, exactCount: payments.filter((item) => item.amount.amount.toFixed(2) === total.amount.toFixed(2)).length };
    const locked = await deps.findOrderForUpdate(orderId, companyId);
    if (!locked.success) return locked;
    const current = locked.data ? reportForMatch(locked.data, paymentId) : null;
    if (!locked.data || !current?.eligible) return ok({ kind: "not_eligible", ...ids, ...counts });
    const lockedClass = classifyReport(current.report, rules);
    if (lockedClass !== "matchable") return ok({ kind: lockedClass, ...ids, ...counts });
    const decision = decideForReport(current.report, payments, now, rules);
    if (decision.kind === "no_name_match" || decision.kind === "ambiguous") return ok({ kind: decision.kind, ...ids, ...counts });
    const read = decision.payment;
    const reports = await deps.findEligibleReportsBefore(read.occurredAt, total.currency);
    if (!reports.success) return reports;
    const others = reports.data.filter((item) => item.paymentId !== paymentId);
    const full: Counts = { ...counts, reportCount: reports.data.length, competitorCount: others.filter((item) => pairs(read, item, now, rules)).length };
    const verdict = decideWithCompetitors(decision, others, now, rules);
    if (verdict.kind === "competing" || verdict.kind === "notice_competing") return ok({ kind: verdict.kind, ...ids, ...full });
    if (verdict.kind === "confirm") {
      const confirmed = await deps.confirm({ companyId, orderId, paymentId, walletPaymentId: read.id, actor: { kind: "system" }, mode: "automatic" });
      if (!confirmed.success) return confirmed;
      const { order, stockDue } = confirmed.data;
      const stockStatus: StockStatus = order.stockDeducted ? "deducted" : stockDue?.kind ?? "not_due";
      const paymentMethodAttached = order.payments.some((item) => item.id === paymentId && item.status === "confirmed" && item.paymentMethod !== undefined);
      return ok({ kind: "confirmed", ...ids, walletPaymentId: read.id, stockStatus, paymentMethodAttached, ...full });
    }
    const payment = locked.data.payments.find((item) => item.id === paymentId) as Payment;
    const noticed = noticeAmountMismatch(payment, { provider: read.provider, amount: read.amount, code: read.code, occurredAt: read.occurredAt });
    if (!noticed.success) return err(racedError);
    const saved = await deps.updatePayment(noticed.data, companyId, "reported");
    if (!saved.success) return saved.error.code === "PAYMENT_CONFLICT" ? err(racedError) : saved;
    return ok({ kind: "amount_mismatch", ...ids, walletPaymentId: read.id, ...full });
  });
  if (!result.success && result.error.code === "WALLET_MATCH_RACED") return ok({ kind: "raced", ...ids, ...noCounts });
  return result;
}

const resultOf = (outcomes: readonly MatchOutcome[], truncation: MatchTruncation | null = null): MatchResult =>
  ({ outcomes, truncated: truncation !== null, truncation, maxReportCount: Math.max(0, ...outcomes.map((item) => item.reportCount)) });

/**
 * A report seed evaluates that report; a read-payment seed reads the reports it pairs with in one short transaction and then evaluates each in its own,
 * exact-amount reports first, within the seed bounds. `rules` is `null` for a country without name rules: nothing is read and nothing is matched.
 */
export async function matchWalletPayment(seed: MatchSeed, access: Readonly<{ companyId: CompanyId }>, rules: NameMatchRules | null,
  deps: MatchWalletPaymentDependencies): Promise<Result<MatchResult, MatchWalletPaymentError>> {
  if (!rules) return ok(resultOf([{ kind: "no_name_rules", orderId: null, paymentId: null, ...noCounts }]));
  const context: Context = { companyId: access.companyId, rules, deps };
  if (seed.kind === "report") {
    const evaluated = await evaluateReport(seed.orderId, seed.paymentId, context);
    return evaluated.success ? ok(resultOf([evaluated.data])) : evaluated;
  }
  const started = deps.clock();
  const preliminary = await deps.transaction(access.companyId, async () => {
    const now = deps.clock();
    const found = await deps.findPairablePayment(seed.walletPaymentId, new Date(now.getTime() - walletMatchWindowMs));
    if (!found.success) return found;
    if (!found.data) return ok(null);
    const read = found.data;
    const reports = await deps.findEligibleReportsBefore(read.occurredAt, read.amount.currency);
    if (!reports.success) return reports;
    const isExact = (item: NamedReport) => item.total.amount.toFixed(2) === read.amount.amount.toFixed(2);
    const named = reports.data.filter((item) => !item.noticed && item.buyerName !== null && namesMatch(item.buyerName, read.senderName, rules))
      .sort((a, b) => Number(isExact(b)) - Number(isExact(a)) || a.paymentId.localeCompare(b.paymentId));
    return ok({ read, named, reportCount: reports.data.length });
  });
  if (!preliminary.success) return preliminary;
  if (!preliminary.data) return ok(resultOf([{ kind: "not_eligible", orderId: null, paymentId: null, ...noCounts }]));
  const { read, named, reportCount } = preliminary.data;
  const counts: Counts = { ...noCounts, paymentCount: 1, reportCount };
  if (!named.length) return ok(resultOf([{ kind: "no_name_match", orderId: null, paymentId: null, ...counts }]));
  const outcomes: MatchOutcome[] = [];
  for (const [index, report] of named.entries()) {
    const reason = index >= deps.limits.seedReports ? "max_reports" as const : deps.clock().getTime() - started.getTime() >= deps.limits.seedBudgetMs ? "budget" as const : null;
    if (reason) return ok(resultOf(outcomes, { reason, evaluatedCount: index, remainingCount: named.length - index }));
    const evaluated = await evaluateReport(report.orderId, report.paymentId, context);
    if (!evaluated.success) return evaluated;
    outcomes.push(evaluated.data);
    if (evaluated.data.kind === "confirmed" && evaluated.data.walletPaymentId === read.id) break;
  }
  return ok(resultOf(outcomes));
}
