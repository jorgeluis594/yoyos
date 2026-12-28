import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { salesTimeZone } from "@shared/orders-date";
import { instantToWallTime, wallTimeToInstant } from "@shared/store-time";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { EventBusError, EventHandler, EventHandlerError, ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import { importSocialAccountVideos, type ImportDependencies } from "@core/src/features/social-publications/application/import-social-account-videos";
import { recordSocialAccountImportFailure } from "@core/src/features/social-publications/application/record-social-account-import-failure";
import { requestSocialAccountImports } from "@core/src/features/social-publications/application/request-social-account-imports";
import { socialImportDeadlineMs } from "@core/src/features/social-publications/application/social-import-policy";
import { openStoredAccess, sealStoredAccess } from "@core/src/features/social-publications/infrastructure/access-seal";
import { socialAccountEnv } from "@core/src/features/social-publications/infrastructure/social-account-env";
import { configuredSocialNetwork } from "@core/src/features/social-publications/infrastructure/social-network";
import * as imports from "@core/src/features/social-publications/infrastructure/social-import-repository";
import { randomUUID } from "node:crypto";
import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";

/** The worker side of the TikTok import: the event handler, its dead letter and the daily run. Nothing here is evaluated while modules load. */

const logAt = (level: "info" | "warn" | "error", event: string, fields: Readonly<Record<string, unknown>>) => log[level]({ event, ...fields }, event);
const keyMissing = { code: "TOKEN_KEY_MISSING" as const, message: "The social account token key is not configured" };

/** The pause after a rate limit; an abort ends it early and the next call then fails on the same signal. */
const wait = (seconds: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) return resolve();
  const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
  const timer = setTimeout(done, seconds * 1000);
  signal.addEventListener("abort", done, { once: true });
});

/** One page in one tenant transaction; a database failure while opening, timing out or committing it is the same retryable answer. */
async function pageTransaction(rows: Parameters<typeof imports.upsertImportedPublications>[0]): Promise<Result<Readonly<{ inserted: number; updated: number }>, PersistenceError>> {
  try {
    return await withinTransaction(() => imports.upsertImportedPublications(rows), { timeout: 10_000, lockTimeoutMs: 3_000, statementTimeoutMs: 8_000 });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The import page could not be saved.", stage: "page_transaction", cause });
  }
}

const importDependencies = (): ImportDependencies => {
  const network = configuredSocialNetwork();
  return {
    clock: () => new Date(),
    wait,
    deadlineMs: socialImportDeadlineMs,
    findConnectionForImport: imports.findConnectionForImport,
    openAccess: (sealed) => socialAccountEnv.tokenKey ? openStoredAccess(sealed, socialAccountEnv.tokenKey) : err(keyMissing),
    sealAccess: (access) => socialAccountEnv.tokenKey ? sealStoredAccess(access, socialAccountEnv.tokenKey) : err(keyMissing),
    refreshAccess: network.refreshAccess,
    saveRefreshedAccess: imports.saveRefreshedAccess,
    listVideos: network.listVideos,
    newId: () => randomUUID() as SocialPublicationId,
    upsertImportedPublications: pageTransaction,
    markImportSucceeded: imports.markImportSucceeded,
    markAccessEnded: imports.markAccessEnded,
    log: logAt,
  };
};

/** Runs inside the company's isolation. Everything but a retryable failure ends the job successfully. */
export const importSocialAccountVideosHandler: EventHandler<AppEvents, "social_account_import_requested"> = (payload, metadata, context) =>
  withTenantIsolation(payload.companyId, async () => {
    const imported = await importSocialAccountVideos(payload, metadata, context, importDependencies());
    return imported.success ? ok(undefined) : err(imported.error);
  });

/** Its success deletes the failed source job and releases the company's ordering key. */
export const recordSocialAccountImportFailureHandler: EventHandler<AppEvents, "social_account_import_requested"> = (payload) =>
  withTenantIsolation(payload.companyId, async (): Promise<Result<void, EventHandlerError>> => {
    const recorded = await recordSocialAccountImportFailure(payload, {
      clock: () => new Date(),
      markImportFailed: imports.markImportFailed,
      log: (event, fields) => logAt("error", event, fields),
    });
    return recorded.success ? ok(undefined) : err(recorded.error);
  });

const dayStart = (at: Date) => wallTimeToInstant({ day: instantToWallTime(at, salesTimeZone).day, time: "00:00" }, salesTimeZone);

export type PublishImportRequested = (name: "social_account_import_requested", payload: AppEvents["social_account_import_requested"]) => Promise<Result<void, EventBusError>>;

/**
 * The job `request-social-account-imports`: one event per connected account not imported since 00:00 of the sales time zone.
 * The publisher comes from `src/composition/scheduled-jobs.ts`, so this module never imports the event bus (that would close a cycle through the handlers).
 */
export const requestSocialAccountImportsJob = (publishEvent: PublishImportRequested): ScheduledJobHandler => async () => {
  const requested = await requestSocialAccountImports({
    clock: () => new Date(),
    dayStart,
    listConnectedAccounts: imports.listConnectedAccounts,
    requestImport: (account) => withTenantIsolation(account.companyId, () =>
      publishEvent("social_account_import_requested", { companyId: account.companyId, connectionId: account.connectionId })),
    log: logAt,
  });
  return requested.success ? ok(undefined) : err(requested.error);
};
