import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MarkedCompany, PurgeError } from "@core/src/features/account-deletion/application/delete-marked-companies";

/** The product promises 30 days; an alert this early leaves time to fix what fails. */
const overdueAfterDays = 3;
const dayMs = 24 * 60 * 60 * 1000;

export type AlertError = PurgeError | Readonly<{ code: "ALERT_NOT_SENT"; message: string }>;
export type NotifyOverdueDeletions = (companies: readonly MarkedCompany[], idempotencyKey: string) => Promise<Result<null, AlertError>>;

export type AlertOverdueCompanyDeletionsDeps = Readonly<{
  listMarkedCompanies: () => Promise<Result<readonly MarkedCompany[], PurgeError>>;
  /** Null without a recipient or an email sender; `reportUnconfigured` says which is missing. */
  notify: NotifyOverdueDeletions | null;
  reportUnconfigured: () => void;
  log: Readonly<{ error: (fields: Record<string, unknown>, message: string) => void }>;
  clock: () => Date;
}>;

/** One email with every company marked for longer than the limit: id and date, never the name. */
export async function alertOverdueCompanyDeletions(deps: AlertOverdueCompanyDeletionsDeps): Promise<Result<Readonly<{ overdue: number }>, AlertError>> {
  const listed = await deps.listMarkedCompanies();
  if (!listed.success) return listed;
  const now = deps.clock();
  const overdue = listed.data.filter((company) => now.getTime() - company.requestedAt.getTime() > overdueAfterDays * dayMs);
  if (overdue.length === 0) return ok({ overdue: 0 });
  for (const { companyId, requestedAt } of overdue) {
    const markedDays = Math.floor((now.getTime() - requestedAt.getTime()) / dayMs);
    deps.log.error({ event: "company_deletion_overdue", companyId, markedDays }, "company_deletion_overdue");
  }
  if (!deps.notify) {
    deps.reportUnconfigured();
    return err({ code: "ALERT_NOT_SENT", message: "The alert has no recipient or sender" });
  }
  const sent = await deps.notify(overdue, `company-deletion-overdue-${now.toISOString().slice(0, 10)}`);
  return sent.success ? ok({ overdue: overdue.length }) : sent;
}
