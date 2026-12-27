import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { problemOf, type TaxDocumentProblemCause } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { DescribedTaxDocumentProblem } from "@core/src/features/invoicing/application/describe-tax-document-problem";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type NewTaxSubmissionAlert = Readonly<{ saleDocumentId: SaleDocumentId; cause: TaxDocumentProblemCause; startedAt: Date }>;
export type PendingTaxSubmissionAlert = NewTaxSubmissionAlert & Readonly<{ companyId: CompanyId; attempts: number; orderId: OrderId; kind: TaxDocumentKind; series: Series; number: DocumentNumber }>;
export type TaxDocumentProblemNotice = DescribedTaxDocumentProblem & Readonly<{ companyId: CompanyId }>;
export type AlertNotSent = Readonly<{ code: "ALERT_NOT_SENT"; message: string }>;
export type NotifyTaxDocumentProblem = (notice: TaxDocumentProblemNotice, idempotencyKey: string) => Promise<Result<null, AlertNotSent>>;

/** Rows that can be parsed, and how many could not. Each unreadable one is already logged by the repository. */
export type StoredSubmissions = Readonly<{ submissions: readonly TaxSubmission[]; unreadable: number }>;

export type SendTaxSubmissionAlertsDeps = Readonly<{
  listCompaniesWithDueAlerts: (now: Date) => Promise<Result<readonly CompanyId[], PersistenceUnavailable>>;
  /** Submissions with a problem and no alert row for it. */
  findUnrecordedProblems: (companyId: CompanyId, now: Date) => Promise<Result<StoredSubmissions, PersistenceUnavailable>>;
  recordAlerts: (companyId: CompanyId, alerts: readonly NewTaxSubmissionAlert[]) => Promise<Result<null, PersistenceUnavailable>>;
  /** Oldest first, at most `limit`. */
  findPendingAlerts: (companyId: CompanyId, limit: number) => Promise<Result<readonly PendingTaxSubmissionAlert[], PersistenceUnavailable>>;
  findCompanyName: (companyId: CompanyId) => Promise<Result<string | null, PersistenceUnavailable>>;
  findOrderNumbers: (companyId: CompanyId, ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, PersistenceUnavailable>>;
  /** `null` when the recipient or the sender is not configured: alerts are recorded and stay pending. */
  notifyProblem: NotifyTaxDocumentProblem | null;
  /** Only while the alert is still pending. */
  settleAlert: (alert: PendingTaxSubmissionAlert, next: Readonly<{ status: "pending" | "sent" | "failed"; attempts: number }>) => Promise<Result<null, PersistenceUnavailable>>;
  limits: Readonly<{ maxAttempts: number; perCompany: number; startCutoffMs: number }>;
  log: InvoicingLog;
  clock: () => Date;
}>;

/**
 * One run of the alert job. The stored submissions are the source of truth: each new problem gets one alert row, and the pending rows are emailed. Only the
 * alert rows are written, so a run never delays or changes a send or a check. No send starts after the cutoff or once `signal` aborts.
 */
export async function sendTaxSubmissionAlerts(signal: AbortSignal, deps: SendTaxSubmissionAlertsDeps): Promise<Result<null, PersistenceUnavailable>> {
  const started = deps.clock().getTime();
  const canSend = () => !signal.aborted && deps.clock().getTime() - started < deps.limits.startCutoffMs;
  const listed = await deps.listCompaniesWithDueAlerts(deps.clock());
  if (!listed.success) {
    deps.log.error({ event: "tax_submission_alerts_run_failed", stage: "list_companies", companyId: null, errorCode: listed.error.code }, "tax_submission_alerts_run_failed");
    return err(listed.error);
  }
  for (const companyId of listed.data) {
    try {
      await recordProblems(companyId, deps);
      // The pending alerts are sent even when recording failed: they are already rows of their own.
      if (deps.notifyProblem && canSend()) await sendPending(companyId, deps.notifyProblem, canSend, deps);
    } catch (cause) {
      deps.log.error({ event: "tax_submission_alerts_run_failed", stage: "company", companyId, errorCode: "UNEXPECTED", err: cause }, "tax_submission_alerts_run_failed");
    }
  }
  return ok(null);
}

function runFailed(deps: SendTaxSubmissionAlertsDeps, stage: string, companyId: CompanyId, error: PersistenceUnavailable): void {
  deps.log.error({ event: "tax_submission_alerts_run_failed", stage, companyId, errorCode: error.code }, "tax_submission_alerts_run_failed");
}

async function recordProblems(companyId: CompanyId, deps: SendTaxSubmissionAlertsDeps): Promise<void> {
  const now = deps.clock();
  const found = await deps.findUnrecordedProblems(companyId, now);
  if (!found.success) return runFailed(deps, "find_problems", companyId, found.error);
  const alerts = found.data.submissions.flatMap((submission): NewTaxSubmissionAlert[] => {
    const problem = problemOf(submission);
    return problem ? [{ saleDocumentId: submission.saleDocumentId, cause: { kind: problem.kind, reason: problem.reason } as TaxDocumentProblemCause, startedAt: problem.startedAt ?? now }] : [];
  });
  if (alerts.length === 0) return;
  const recorded = await deps.recordAlerts(companyId, alerts);
  if (!recorded.success) runFailed(deps, "record_alerts", companyId, recorded.error);
}

async function sendPending(companyId: CompanyId, notify: NotifyTaxDocumentProblem, canSend: () => boolean, deps: SendTaxSubmissionAlertsDeps): Promise<void> {
  const pending = await deps.findPendingAlerts(companyId, deps.limits.perCompany);
  if (!pending.success) return runFailed(deps, "find_pending", companyId, pending.error);
  if (pending.data.length === 0) return;
  const name = await deps.findCompanyName(companyId);
  if (!name.success) return runFailed(deps, "company_name", companyId, name.error);
  const numbers = await deps.findOrderNumbers(companyId, pending.data.map((alert) => alert.orderId));
  if (!numbers.success) return runFailed(deps, "order_numbers", companyId, numbers.error);
  for (const alert of pending.data) {
    if (!canSend()) return;
    // The key and the content are the same on every attempt, so the provider discards a repeat of an email it already took.
    const sent = await notify({ companyId, companyName: name.data ?? companyId, orderNumber: numbers.data.get(alert.orderId) ?? null, kind: alert.kind, series: alert.series,
      number: alert.number, cause: alert.cause, startedAt: alert.startedAt }, `tax-submission-alert:${alert.saleDocumentId}:${alert.cause.kind}`);
    const attempts = alert.attempts + 1;
    const status = sent.success ? "sent" : attempts >= deps.limits.maxAttempts ? "failed" : "pending";
    const settled = await deps.settleAlert(alert, { status, attempts });
    if (!settled.success) runFailed(deps, "settle_alert", companyId, settled.error);
    const identity = { companyId, saleDocumentId: alert.saleDocumentId, problem: alert.cause.kind };
    if (sent.success) deps.log.info({ event: "tax_submission_alert_sent", ...identity, reason: alert.cause.reason, attempt: attempts }, "tax_submission_alert_sent");
    else if (status === "failed") deps.log.error({ event: "tax_submission_alert_failed", ...identity, attempts, errorCode: sent.error.code }, "tax_submission_alert_failed");
    else deps.log.warn({ event: "tax_submission_alert_not_sent", ...identity, attempt: attempts, errorCode: sent.error.code }, "tax_submission_alert_not_sent");
  }
}
