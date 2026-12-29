import { err, ok } from "@shared/functional";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { configuredSender } from "@core/src/shared/emails/composition";
import type { ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import { findCompanyAccess } from "@core/src/features/companies/composition";
import { orders } from "@core/src/features/orders/composition";
import { sendTaxSubmissionAlerts, type SendTaxSubmissionAlertsDeps } from "@core/src/features/invoicing/application/send-tax-submission-alerts";
import { findPendingAlerts, findUnrecordedProblems, listCompaniesWithDueAlerts, recordAlerts, settleAlert } from "@core/src/features/invoicing/infrastructure/tax-submission-alerts-repository";
import { readRejectedListedDays, readTaxSubmissionAlertsEnv } from "@core/src/features/invoicing/infrastructure/tax-submission-alerts-env";
import { checkTaxDocument, type CheckTaxDocumentDeps, type CheckTaxDocumentInput } from "@core/src/features/invoicing/application/check-tax-document";
import { listTaxDocumentProblems, type ListTaxDocumentProblemsDeps, type ListTaxDocumentProblemsInput } from "@core/src/features/invoicing/application/list-tax-document-problems";
import { findProblemSubmissions, findSubmissionByNumber, listCompaniesWithProblems } from "@core/src/features/invoicing/infrastructure/tax-document-problems-repository";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { createNotifyTaxDocumentProblem } from "@core/src/features/invoicing/infrastructure/emails/tax-document-problem-email";

const alertsEnv = readTaxSubmissionAlertsEnv(process.env);
/** A send starts by 40 s and waits at most 10 s, so the run ends before the job's 58 s expiry. */
const limits = { maxAttempts: alertsEnv.maxAttempts, perCompany: 20, startCutoffMs: 40_000 };

/** The founder's address for the worker's alerts; other features send theirs there too. */
export const workerAlertRecipient = alertsEnv.recipient;

const unreadable = () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read the company" });

const findCompanyName = async (companyId: CompanyId) => {
  const access = await findCompanyAccess(companyId);
  return access.success ? ok(access.data?.company.name ?? null) : unreadable();
};
const findOrderNumbers = (companyId: CompanyId, ids: readonly OrderId[]) => withTenantIsolation(companyId, () => orders.findOrderNumbers(ids));

const deps: SendTaxSubmissionAlertsDeps = {
  listCompaniesWithDueAlerts,
  findUnrecordedProblems: (companyId, now) => withTenantIsolation(companyId, () => findUnrecordedProblems(companyId, now)),
  recordAlerts: (companyId, alerts) => withTenantIsolation(companyId, () => recordAlerts(companyId, alerts)),
  findPendingAlerts: (companyId, limit) => withTenantIsolation(companyId, () => findPendingAlerts(companyId, limit)),
  findCompanyName, findOrderNumbers,
  notifyProblem: alertsEnv.recipient && configuredSender.success ? createNotifyTaxDocumentProblem(configuredSender.data, alertsEnv.recipient) : null,
  settleAlert: (alert, next) => withTenantIsolation(alert.companyId, () => settleAlert(alert, next)),
  limits, log, clock: () => new Date(),
};

/** One run with the wiring above; `overrides` lets tests replace the email and narrow the companies. */
export const runTaxSubmissionAlerts = (signal: AbortSignal, overrides: Partial<SendTaxSubmissionAlertsDeps> = {}) => sendTaxSubmissionAlerts(signal, { ...deps, ...overrides });

/** Called once by the worker at startup: without a recipient or a sender the alerts stay pending. */
export function warnIfTaxSubmissionAlertsUnconfigured(): void {
  const missing = [...(alertsEnv.recipient ? [] : ["recipient"]), ...(configuredSender.success ? [] : ["sender"])];
  if (missing.length > 0) log.error({ event: "tax_submission_alerts_unconfigured", missing }, "tax_submission_alerts_unconfigured");
}

/** The job `send-tax-submission-alerts`. */
export const sendTaxSubmissionAlertsJob: ScheduledJobHandler = async ({ signal }) => {
  const result = await runTaxSubmissionAlerts(signal);
  return result.success ? ok(undefined) : err({ ...result.error, retryable: false });
};

const listDeps: ListTaxDocumentProblemsDeps = {
  listCompaniesWithProblems,
  findProblemSubmissions: (companyId, filters, now) => withTenantIsolation(companyId, () => findProblemSubmissions(companyId, filters, now)),
  findCompanyName, findOrderNumbers, rejectedListedDays: readRejectedListedDays(process.env), clock: () => new Date(),
};

/** `tax-documents:report`. */
export const listConfiguredTaxDocumentProblems = (input: ListTaxDocumentProblemsInput) => listTaxDocumentProblems(input, listDeps);

const checkDocumentDeps: CheckTaxDocumentDeps = {
  findCompany: async (companyId) => {
    const access = await findCompanyAccess(companyId);
    return access.success ? ok(access.data?.company ?? null) : err(access.error.code === "INVALID_STORED_DATA" ? { code: "INVALID_STORED_DATA" as const, message: access.error.message } : { code: "PERSISTENCE_UNAVAILABLE" as const, message: access.error.message });
  },
  findSubmissionByNumber: (companyId, series, number) => withTenantIsolation(companyId, () => findSubmissionByNumber(companyId, series, number)),
  // No seller asks: the manual check only reads the company and its country from the access.
  checkSubmission: ({ companyId, country, ...target }) => withTenantIsolation(companyId, () => saleDocuments.checkTaxSubmission({ companyId, country, userId: "tax-documents:check" }, target, new AbortController().signal)),
};

/** `tax-documents:check`. */
export const checkConfiguredTaxDocument = (input: CheckTaxDocumentInput) => checkTaxDocument(input, checkDocumentDeps);
