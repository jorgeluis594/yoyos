import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { deleteConfiguredExpiredCatalogOrders, deleteConfiguredExpiredMessageTraces, deleteConfiguredExpiredScreenshotCases } from "@core/src/features/orders/composition";
import { deleteConfiguredExpiredWalletPayments, expiredWalletPaymentCutoff } from "@core/src/features/wallet-payments/composition";
import { STOCK_DEDUCTION_RECOVERY_CRON } from "@core/src/features/orders/application/recover-due-stock-deductions";
import { invoicingEnabled } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { checkTaxSubmissionsJob } from "@core/src/features/invoicing/sale-document-composition";
import { sendTaxSubmissionAlertsJob } from "@core/src/features/invoicing/tax-document-problems-composition";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { createRecoverDueDocumentsJob } from "@core/src/features/invoicing/due-document-composition";
import { orders } from "@core/src/features/orders/composition";
import { republishConfiguredDueReplies } from "@core/src/features/automatic-replies/composition";
import { requestDueMessageHistory } from "@core/src/features/messaging-connection/composition";
import { requestSocialAccountImportsJob } from "@core/src/features/social-publications/import-composition";
import { socialAccountEnv } from "@core/src/features/social-publications/infrastructure/social-account-env";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { log } from "@core/src/shared/infrastructure/logger";
import type {
  AnyEventSubscription, BlockedKeysReader, EventBusError, JobScheduler, ScheduledJobHandler, ScheduledJobPolicy, Unsubscribe,
} from "@core/src/shared/events/application/contracts";
import { salesTimeZone } from "@shared/orders-date";

export type ScheduledJob = Readonly<{ name: string; cron: string; tz: string; handler: ScheduledJobHandler; policy?: ScheduledJobPolicy }>;

const dayMs = 24 * 60 * 60 * 1000;

export function catalogOrderTtlDays(value = process.env.CATALOG_ORDER_TTL_DAYS): Result<number, Readonly<{ code: "INVALID_CONFIGURATION"; message: string }>> {
  const parsed = z.coerce.number().int().min(1).default(7).safeParse(value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_CONFIGURATION", message: "CATALOG_ORDER_TTL_DAYS must be a positive integer" });
}

export function deleteExpiredCatalogOrdersJob(
  ttlDays: number,
  now: () => Date = () => new Date(),
  deleteOrders = deleteConfiguredExpiredCatalogOrders,
): ScheduledJobHandler {
  return async () => {
    const started = now();
    const cutoff = new Date(started.getTime() - ttlDays * dayMs);
    const result = await deleteOrders({ cutoff });
    if (!result.success) {
      log.error({ event: "catalog_order_cleanup_failed", errorCode: result.error.code, err: result.error }, "Catalog order cleanup failed");
      return err({ ...result.error, retryable: true });
    }
    log.info({ event: "catalog_orders_deleted", ...result.data, cutoff: cutoff.toISOString(),
      durationMs: now().getTime() - started.getTime() }, "Expired catalog orders deleted");
    return ok(undefined);
  };
}

/** Traces and masked texts carry their own `expiresAt`, so the cutoff is now; the retention days only set that date when a trace is built. */
export function deleteExpiredMessageTracesJob(
  now: () => Date = () => new Date(),
  deleteTraces = deleteConfiguredExpiredMessageTraces,
  batchSize = 500,
): ScheduledJobHandler {
  return async () => {
    const started = now();
    const result = await deleteTraces({ cutoff: started, batchSize });
    if (!result.success) {
      log.error({ event: "message_trace_cleanup_failed", errorCode: result.error.code, err: result.error }, "Message trace cleanup failed");
      return err({ ...result.error, retryable: true });
    }
    log.info({ event: "message_traces_deleted", deletedTraces: result.data.deletedTraces, deletedTexts: result.data.deletedTexts, companies: result.data.companies,
      failedCompanies: result.data.failedCompanies, durationMs: now().getTime() - started.getTime() }, "Expired message traces deleted");
    return ok(undefined);
  };
}

/** Cases carry their own `expiresAt` (90 days after the message), so the cutoff is now; the batch size comes from `SCREENSHOT_CASE_DELETE_BATCH`. */
export function deleteExpiredScreenshotCasesJob(
  now: () => Date = () => new Date(),
  deleteCases = deleteConfiguredExpiredScreenshotCases,
): ScheduledJobHandler {
  return async () => {
    const started = now();
    const result = await deleteCases({ cutoff: started });
    if (!result.success) {
      log.error({ event: "screenshot_case_cleanup_failed", errorCode: result.error.code, err: result.error }, "Screenshot case cleanup failed");
      return err({ ...result.error, retryable: true });
    }
    log.info({ event: "screenshot_cases_deleted", companies: result.data.companies, deleted: result.data.deleted, failedCompanies: result.data.failedCompanies,
      durationMs: now().getTime() - started.getTime() }, "Expired screenshot cases deleted");
    return ok(undefined);
  };
}

/**
 * Read payments live one hour from `occurredAt`; every read also filters by that window, so a late sweep never makes an expired row a candidate.
 * A failed company does not stop the pass, but the run answers a retryable error afterwards so it is logged and counted (the next minute runs anyway).
 */
export function deleteExpiredWalletPaymentsJob(
  now: () => Date = () => new Date(),
  deletePayments = deleteConfiguredExpiredWalletPayments,
  batchSize = 500,
): ScheduledJobHandler {
  return async () => {
    const started = now();
    const result = await deletePayments({ cutoff: expiredWalletPaymentCutoff(started), batchSize });
    if (!result.success) {
      log.error({ event: "wallet_payment_cleanup_failed", errorCode: result.error.code, err: result.error }, "Wallet payment cleanup failed");
      return err({ ...result.error, retryable: true });
    }
    const durationMs = now().getTime() - started.getTime();
    if (result.data.failedCompanies > 0) {
      log.error({ event: "wallet_payment_cleanup_failed", errorCode: "PERSISTENCE_UNAVAILABLE", failedCompanies: result.data.failedCompanies }, "Wallet payment cleanup failed for some companies");
      log.info({ event: "wallet_payments_deleted", ...result.data, durationMs }, "Expired read payments deleted");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Wallet payment cleanup failed for some companies", retryable: true });
    }
    log.info({ event: "wallet_payments_deleted", ...result.data, durationMs }, "Expired read payments deleted");
    return ok(undefined);
  };
}

/** Once a minute, no retry (the next minute is the retry), expiry below the slot, standard queue: the pattern of the wallet cleanup. */
export const dueRepliesPolicy: ScheduledJobPolicy = { retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" };

/** Chats whose pause ended, whose event was lost or whose settings changed are published again. */
export const republishDueRepliesJob: ScheduledJobHandler = async ({ signal }) => {
  const republished = await republishConfiguredDueReplies(signal, (payload) => applicationEventBus().publishEvent("buyer_reply_due", payload),
    (payload) => applicationEventBus().publishEvent("team_notice_due", payload));
  return republished.success ? ok(undefined) : err({ ...republished.error, retryable: true });
};

/** Due document requests whose event was lost, or whose last attempt failed, are published again. */
export const recoverDueDocumentsJob: ScheduledJobHandler = (context) =>
  createRecoverDueDocumentsJob(orders, (payload) => applicationEventBus().publishEvent("order_document_due", payload))(context);

/** Contacts and history of newly connected numbers. A job over the connection's columns: a lost event would leave the request unmade. */
export const requestMessageHistoryJob: ScheduledJobHandler = async ({ signal }) => {
  const requested = await requestDueMessageHistory(signal);
  return requested.success ? ok(undefined) : err({ ...requested.error, retryable: true });
};

/** Once a minute, no retry (the next minute is the retry), expiry below the slot, standard queue: the pattern of the wallet cleanup. */
export const messageHistoryPolicy: ScheduledJobPolicy = { retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" };

/** Ids of the handlers whose queue holds a chat key while a job is failed (those with an `orderingKey`). */
export function orderedHandlerIds(handlers: readonly AnyEventSubscription<AppEvents>[]): readonly string[] {
  return handlers.filter(handler => handler.policy.orderingKey !== undefined).map(handler => handler.id);
}

/** A failed job holds its ordering key until its dead-letter handler deletes it, so a key listed here is a stuck chat. */
export function reportBlockedChatKeysJob(reader: BlockedKeysReader, handlerIds: readonly string[]): ScheduledJobHandler {
  return async () => {
    for (const handlerId of handlerIds) {
      const blocked = await reader.listBlockedKeys(handlerId);
      if (!blocked.success) {
        log.error({ event: "blocked_chat_keys_check_failed", handlerId, errorCode: blocked.error.code, err: blocked.error }, "Blocked chat keys check failed");
        return err({ ...blocked.error, retryable: true });
      }
      if (blocked.data.length > 0) {
        log.error({ event: "orders_chat_queue_blocked", handler: handlerId, blockedKeys: blocked.data.length }, "Chat queue blocked by a failed job");
      }
    }
    return ok(undefined);
  };
}

/**
 * Recovery runs once a minute with three passes inside the run (pg-boss sends at most one cron job per minute across replicas).
 * No retry (the next minute is the retry) and expiry below the slot, so a stuck run frees the queue before the next one.
 * Not `stately`: measured on pg-boss 12.35, a stately job created after a 40 s run started up to 55 s late, while a standard queue started within 1 s.
 * A run lasts under 55 s (the last pass starts by 45 s and is capped at 10 s), so runs do not overlap; if one did, the listener's row locks keep it correct.
 */
export const stockDeductionRecoveryPolicy: ScheduledJobPolicy = { retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" };

/** Checks of the submissions in doubt, of SUNAT and of the missing XML: once a minute, no retry (the next minute is the retry), expiry below the slot, standard queue. A run stops starting checks at 45 s. */
export const taxSubmissionChecksPolicy: ScheduledJobPolicy = { retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" };

/** The alerts of failed boletas and facturas: once a minute, no retry, expiry below the slot, standard queue. Its own job, so a slow email takes no time from the checks. */
export const taxSubmissionAlertsPolicy: ScheduledJobPolicy = { retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" };

/** Once a minute, no retry (the next minute is the retry), expiry below the slot, standard queue: the pattern of the stock recovery. */
export const walletPaymentCleanupPolicy: ScheduledJobPolicy = { retryLimit: 0, expireInSeconds: 58, queuePolicy: "standard" };

export function scheduledJobs(
  catalogOrderTtl: number,
  blockedKeys: Readonly<{ reader: BlockedKeysReader; handlerIds: readonly string[] }>,
  recoverStockDeductions: ScheduledJobHandler,
  deleteMessageTraces: ScheduledJobHandler = deleteExpiredMessageTracesJob(),
  checkTaxSubmissions: ScheduledJobHandler = checkTaxSubmissionsJob,
  invoicing: boolean = invoicingEnabled,
  requestSocialImports: ScheduledJobHandler = requestSocialAccountImportsJob((name, payload) => applicationEventBus().publishEvent(name, payload)),
  socialImportCron: string = socialAccountEnv.import.cron,
  deleteWalletPayments: ScheduledJobHandler = deleteExpiredWalletPaymentsJob(),
  deleteScreenshotCases: ScheduledJobHandler = deleteExpiredScreenshotCasesJob(),
  sendTaxSubmissionAlerts: ScheduledJobHandler = sendTaxSubmissionAlertsJob,
  republishDueReplies: ScheduledJobHandler = republishDueRepliesJob,
  recoverDueDocuments: ScheduledJobHandler = recoverDueDocumentsJob,
  requestHistory: ScheduledJobHandler = requestMessageHistoryJob,
): readonly ScheduledJob[] {
  const jobs: readonly ScheduledJob[] = [
    { name: "delete-expired-catalog-orders", cron: "0 4 * * *", tz: salesTimeZone,
      handler: deleteExpiredCatalogOrdersJob(catalogOrderTtl) },
    { name: "report-blocked-chat-keys", cron: "*/5 * * * *", tz: salesTimeZone,
      handler: reportBlockedChatKeysJob(blockedKeys.reader, blockedKeys.handlerIds) },
    { name: "recover-due-stock-deductions", cron: STOCK_DEDUCTION_RECOVERY_CRON, tz: salesTimeZone,
      handler: recoverStockDeductions, policy: stockDeductionRecoveryPolicy },
    { name: "delete-expired-message-traces", cron: "0 * * * *", tz: salesTimeZone, handler: deleteMessageTraces },
    { name: "delete-expired-screenshot-cases", cron: "5 * * * *", tz: salesTimeZone, handler: deleteScreenshotCases },
    { name: "delete-expired-wallet-payments", cron: "* * * * *", tz: salesTimeZone, handler: deleteWalletPayments, policy: walletPaymentCleanupPolicy },
    { name: "republish-due-buyer-replies", cron: "* * * * *", tz: salesTimeZone, handler: republishDueReplies, policy: dueRepliesPolicy },
    // Registered also with invoicing off: a due request then ends with its reason.
    { name: "recover-due-documents", cron: "* * * * *", tz: salesTimeZone, handler: recoverDueDocuments, policy: dueRepliesPolicy },
    { name: "request-message-history", cron: "* * * * *", tz: salesTimeZone, handler: requestHistory, policy: messageHistoryPolicy },
  ];
  // The daily TikTok import run is requested by the worker only, at the configured time of the sales time zone.
  const withImports: readonly ScheduledJob[] = [...jobs, { name: "request-social-account-imports", cron: socialImportCron, tz: salesTimeZone, handler: requestSocialImports }];
  // With invoicing off (INVOICING_ENABLED) there is nothing to check or to alert about, so neither job is registered.
  return invoicing ? [...withImports, { name: "check-tax-submissions", cron: "* * * * *", tz: salesTimeZone, handler: checkTaxSubmissions, policy: taxSubmissionChecksPolicy },
    { name: "send-tax-submission-alerts", cron: "* * * * *", tz: salesTimeZone, handler: sendTaxSubmissionAlerts, policy: taxSubmissionAlertsPolicy }] : withImports;
}

/** Worker only; the web process never schedules. Registered jobs are released when a later one fails. */
export async function registerScheduledJobs(
  scheduler: JobScheduler,
  jobs: readonly ScheduledJob[],
): Promise<Result<Unsubscribe, EventBusError>> {
  const cleanups: Unsubscribe[] = [];
  const cleanup: Unsubscribe = async () => {
    const results = await Promise.all(cleanups.splice(0).map(unsubscribe => unsubscribe()));
    return results.find(result => !result.success) ?? ok(undefined);
  };
  for (const job of jobs) {
    const registered = await scheduler.schedule(job.name, job.cron, job.handler, { tz: job.tz, ...(job.policy ? { policy: job.policy } : {}) });
    if (!registered.success) {
      await cleanup();
      return registered;
    }
    cleanups.push(registered.data);
  }
  return ok(cleanup);
}
