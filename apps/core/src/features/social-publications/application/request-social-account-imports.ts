import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";

export type ConnectedAccount = Readonly<{ companyId: CompanyId; connectionId: SocialAccountConnectionId }>;

export type RequestImportsDependencies = Readonly<{
  clock: () => Date;
  /** 00:00 of that day in `salesTimeZone`. */
  dayStart: (at: Date) => Date;
  /** Connected accounts whose last successful import is before the instant or missing (the `SECURITY DEFINER` function: ids only). */
  listConnectedAccounts: (notImportedSince: Date) => Promise<Result<readonly ConnectedAccount[], PersistenceError>>;
  /** Publishes the event inside that company's context. */
  requestImport: (account: ConnectedAccount) => Promise<Result<void, EventBusError>>;
  log: (level: "info" | "error", event: string, fields: Readonly<Record<string, unknown>>) => void;
}>;

export type RequestImportsError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "IMPORT_REQUESTS_FAILED"; message: string; retryable: true }>;

/**
 * The daily run: one event per connected account not imported since 00:00 of the sales time zone. A retry lists again with the same day start, so stores whose import
 * already succeeded are not published again; a store still importing gets a second event that is skipped once the first succeeds.
 */
export async function requestSocialAccountImports(deps: RequestImportsDependencies): Promise<Result<Readonly<{ connections: number; failed: number }>, RequestImportsError>> {
  const startedAt = deps.clock();
  const listed = await deps.listConnectedAccounts(deps.dayStart(startedAt));
  if (!listed.success) {
    deps.log("error", "social_account_import_request_failed", { trigger: "daily", errorCode: listed.error.code });
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: listed.error.message, retryable: true });
  }
  let failed = 0;
  for (const account of listed.data) {
    const requested = await deps.requestImport(account);
    if (requested.success) continue;
    failed += 1;
    deps.log("error", "social_account_import_request_failed", { companyId: account.companyId, connectionId: account.connectionId, trigger: "daily", errorCode: requested.error.code });
  }
  deps.log("info", "social_account_imports_requested", { connections: listed.data.length, failed, durationMs: deps.clock().getTime() - startedAt.getTime() });
  if (failed > 0) return err({ code: "IMPORT_REQUESTS_FAILED", message: "Some imports could not be requested.", retryable: true });
  return ok({ connections: listed.data.length, failed });
}
