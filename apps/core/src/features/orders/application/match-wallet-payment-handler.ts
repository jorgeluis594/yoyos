import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { EventHandler, EventHandlerContext, EventHandlerError } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { MatchSeed } from "@core/src/features/orders/domain/wallet-match";
import type { NameMatchRules } from "@core/src/features/orders/domain/name-match";
import type { MatchResult, MatchWalletPaymentError } from "@core/src/features/orders/application/match-wallet-payment";

export type MatchWalletPaymentHandlerDependencies = Readonly<{
  /** Runs the work with the tenant isolation of the company. */
  withTenant: <T>(companyId: string, work: () => T) => T;
  /** The name rules of the company's country, once per job; `null` for a country without rules. A failed read is a failure, never `null`. */
  findNameRules: (companyId: CompanyId) => Promise<Result<NameMatchRules | null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>>;
  match: (seed: MatchSeed, access: Readonly<{ companyId: CompanyId }>, rules: NameMatchRules | null) => Promise<Result<MatchResult, MatchWalletPaymentError>>;
  /** Pending reports above this count log a warning once per job (initial value 500, adjustable). */
  pendingReportsWarn: number;
}>;

/** Only a persistence failure can go away by itself; anything else would fail the same way again. */
const retryable = (error: MatchWalletPaymentError) => error.code === "PERSISTENCE_UNAVAILABLE";

async function run(deps: MatchWalletPaymentHandlerDependencies, seed: MatchSeed, companyId: string, context: EventHandlerContext): Promise<Result<void, EventHandlerError>> {
  const started = performance.now();
  const access = { companyId: companyId as CompanyId };
  const result = await deps.withTenant(companyId, async (): Promise<Result<MatchResult, MatchWalletPaymentError>> => {
    const rules = await deps.findNameRules(access.companyId);
    return rules.success ? deps.match(seed, access, rules.data) : rules;
  });
  const durationMs = Math.round(performance.now() - started);
  // Ids, counts and the result only: never a buyer or sender name, the amount or the code.
  const fields = { seed: seed.kind, companyId, walletPaymentId: seed.kind === "wallet_payment" ? seed.walletPaymentId : undefined, attempt: context.attempt };
  if (result.success) {
    const { outcomes, truncation, maxReportCount } = result.data;
    for (const outcome of outcomes) {
      const walletPaymentId = "walletPaymentId" in outcome ? outcome.walletPaymentId : fields.walletPaymentId;
      log.info({ event: "wallet_payment_match_evaluated", ...fields, orderId: outcome.orderId ?? undefined, paymentId: outcome.paymentId ?? undefined, walletPaymentId,
        result: outcome.kind, paymentCount: outcome.paymentCount, exactCount: outcome.exactCount, competitorCount: outcome.competitorCount, reportCount: outcome.reportCount, durationMs,
        ...(outcome.kind === "confirmed" ? { paymentMethodAttached: outcome.paymentMethodAttached } : {}) }, "wallet_payment_match_evaluated");
    }
    if (truncation && seed.kind === "wallet_payment") log.warn({ event: "wallet_payment_match_seed_truncated", companyId, walletPaymentId: seed.walletPaymentId,
      evaluatedCount: truncation.evaluatedCount, remainingCount: truncation.remainingCount, reason: truncation.reason, durationMs }, "wallet_payment_match_seed_truncated");
    if (maxReportCount > deps.pendingReportsWarn) log.warn({ event: "wallet_match_pending_reports_high", companyId, reportCount: maxReportCount,
      threshold: deps.pendingReportsWarn }, "wallet_match_pending_reports_high");
    return ok(undefined);
  }
  const canRetry = retryable(result.error);
  log.error({ event: "wallet_payment_match_failed", ...fields, orderId: seed.kind === "report" ? seed.orderId : undefined, paymentId: seed.kind === "report" ? seed.paymentId : undefined,
    errorCode: result.error.code, retryable: canRetry }, "wallet_payment_match_failed");
  return err({ code: result.error.code, message: result.error.message, retryable: canRetry });
}

/** The two matching handlers: a buyer's report and a phone's read payment end in the same match, seeded from either side. */
export function createMatchWalletPaymentHandlers(deps: MatchWalletPaymentHandlerDependencies): Readonly<{
  reported: EventHandler<AppEvents, "payment_reported">; received: EventHandler<AppEvents, "wallet_payment_received">;
}> {
  return {
    reported: (payload, _metadata, context) => run(deps, { kind: "report", orderId: payload.orderId, paymentId: payload.paymentId }, payload.companyId, context),
    received: (payload, _metadata, context) => run(deps, { kind: "wallet_payment", walletPaymentId: payload.walletPaymentId }, payload.companyId, context),
  };
}
