import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { EventHandler, EventHandlerContext, EventHandlerError } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { MatchSeed } from "@core/src/features/orders/domain/wallet-match";
import type { MatchOutcome, MatchWalletPaymentError } from "@core/src/features/orders/application/match-wallet-payment";

export type MatchWalletPaymentHandlerDependencies = Readonly<{
  /** Runs the work with the tenant isolation of the company. */
  withTenant: <T>(companyId: string, work: () => T) => T;
  match: (seed: MatchSeed, access: Readonly<{ companyId: CompanyId }>) => Promise<Result<MatchOutcome, MatchWalletPaymentError>>;
}>;

/** Only a persistence failure can go away by itself; anything else would fail the same way again. */
const retryable = (error: MatchWalletPaymentError) => error.code === "PERSISTENCE_UNAVAILABLE";

async function run(deps: MatchWalletPaymentHandlerDependencies, seed: MatchSeed, companyId: string, context: EventHandlerContext): Promise<Result<void, EventHandlerError>> {
  const started = performance.now();
  const result = await deps.withTenant(companyId, () => deps.match(seed, { companyId: companyId as CompanyId }));
  const durationMs = Math.round(performance.now() - started);
  // Ids, counts and the result only: never the sender, the amount or the code.
  const fields = { seed: seed.kind, companyId, orderId: seed.kind === "report" ? seed.orderId : undefined, paymentId: seed.kind === "report" ? seed.paymentId : undefined,
    walletPaymentId: seed.kind === "wallet_payment" ? seed.walletPaymentId : undefined, attempt: context.attempt };
  if (result.success) {
    const outcome = result.data;
    log.info({ event: "wallet_payment_match_evaluated", ...fields, ...(outcome.kind === "confirmed" ? { orderId: outcome.orderId, paymentId: outcome.paymentId, walletPaymentId: outcome.walletPaymentId } : {}),
      result: outcome.kind, candidateCount: outcome.candidateCount, reportCount: outcome.reportCount, durationMs }, "wallet_payment_match_evaluated");
    return ok(undefined);
  }
  const canRetry = retryable(result.error);
  log.error({ event: "wallet_payment_match_failed", ...fields, errorCode: result.error.code, retryable: canRetry }, "wallet_payment_match_failed");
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
