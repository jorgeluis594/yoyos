import { err, ok } from "@shared/functional";
import { alertOverdueCompanyDeletions, type AlertOverdueCompanyDeletionsDeps } from "@core/src/features/account-deletion/application/alert-overdue-company-deletions";
import { deleteMarkedCompanies, type DeleteMarkedCompaniesDeps } from "@core/src/features/account-deletion/application/delete-marked-companies";
import { deleteCompany, deleteRows, hasMessages, listMarkedCompanies } from "@core/src/features/account-deletion/infrastructure/company-purge-repository";
import { companyTables, type CompanyTable } from "@core/src/features/account-deletion/infrastructure/company-tables";
import { createNotifyOverdueDeletions } from "@core/src/features/account-deletion/infrastructure/emails/overdue-deletion-email";
import { workerAlertRecipient } from "@core/src/features/invoicing/tax-document-problems-composition";
import { configuredSender } from "@core/src/shared/emails/composition";
import type { ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import { deleteCompanyJobs } from "@core/src/shared/events/infrastructure/company-jobs";
import { companyImages, deleteImageFile } from "@core/src/shared/images";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

async function images<T>(companyId: string, work: () => Promise<T>) {
  try {
    return ok(await withTenantIsolation(companyId, async () => await work()));
  } catch {
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read or delete the company's images" });
  }
}

const deps: DeleteMarkedCompaniesDeps<CompanyTable> = {
  listMarkedCompanies,
  tables: companyTables,
  imageTable: "Image",
  hasMessages,
  readFiles: (companyId, afterId, limit) => images(companyId, () => companyImages.readAfter(afterId, limit)),
  deleteFile: deleteImageFile,
  deleteImages: (companyId, ids) => images(companyId, () => companyImages.deleteRows(ids)),
  deleteRows,
  deleteJobs: deleteCompanyJobs,
  deleteCompany,
  fileCursors: new Map(),
  log, clock: () => new Date(),
};

/** One run with the wiring above; `overrides` lets tests replace the file storage or make a step fail. */
export const runDeleteMarkedCompanies = (signal: AbortSignal, overrides: Partial<DeleteMarkedCompaniesDeps<CompanyTable>> = {}) =>
  deleteMarkedCompanies(signal, { ...deps, ...overrides });

/** Called by the worker at startup, and by the alert when it has nobody to tell. */
export function warnIfCompanyDeletionAlertUnconfigured(): void {
  const missing = [...(workerAlertRecipient ? [] : ["recipient"]), ...(configuredSender.success ? [] : ["sender"])];
  if (missing.length > 0) log.error({ event: "company_deletion_alert_unconfigured", missing }, "company_deletion_alert_unconfigured");
}

const alertDeps: AlertOverdueCompanyDeletionsDeps = {
  listMarkedCompanies,
  notify: workerAlertRecipient && configuredSender.success ? createNotifyOverdueDeletions(configuredSender.data, workerAlertRecipient) : null,
  reportUnconfigured: warnIfCompanyDeletionAlertUnconfigured,
  log, clock: () => new Date(),
};

export const runOverdueDeletionAlert = (overrides: Partial<AlertOverdueCompanyDeletionsDeps> = {}) =>
  alertOverdueCompanyDeletions({ ...alertDeps, ...overrides });

/** The job `delete-marked-companies`: the next run is the retry. */
export const deleteMarkedCompaniesJob: ScheduledJobHandler = async ({ signal }) => {
  const result = await runDeleteMarkedCompanies(signal);
  return result.success ? ok(undefined) : err({ ...result.error, retryable: false });
};

/** The job `alert-overdue-company-deletions`: a retry could send the email twice, and the next day alerts again. */
export const alertOverdueCompanyDeletionsJob: ScheduledJobHandler = async () => {
  const result = await runOverdueDeletionAlert();
  return result.success ? ok(undefined) : err({ ...result.error, retryable: false });
};
