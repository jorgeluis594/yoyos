import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { taxDocumentKinds, type DocumentNumber, type SaleDocumentId, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { problemCauseOf } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { NewTaxSubmissionAlert, PendingTaxSubmissionAlert, StoredSubmissions } from "@core/src/features/invoicing/application/send-tax-submission-alerts";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { joinedColumns, taxSubmissionFromRow, type TaxSubmissionColumns } from "@core/src/features/invoicing/infrastructure/tax-submission-rows";

/** Every query here runs inside the company's tenant context, except the listing of companies. */

function failure(operation: string, companyId: string | null, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "tax_submission_alert_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "tax_submission_alert_store_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read or write the tax submission alerts" });
}

/** The stored states that may be a problem: the same text as the partial index and the functions of the migration. `problemOf` decides. */
export const problemStates = Prisma.sql`(s.status = 'rejected'
  OR (s.status = 'unconfirmed' AND s."failureReason" IS NOT NULL)
  OR (s.status = 'queued' AND s."nextCheckAt" IS NULL)
  OR (s.status = 'issued' AND s."nextCheckAt" IS NULL AND (s."taxAuthorityStatus" = 'pending' OR s."xmlStoredAt" IS NULL)))`;

/** Between its lookup and its XML step an issued submission looks stopped while the check still runs: its claim says so. */
export const checkNotRunning = (now: Date) => Prisma.sql`NOT (s.status = 'issued' AND s."checkClaimedUntil" IS NOT NULL AND s."checkClaimedUntil" > ${now}::timestamptz)`;

/** The problem a stored problem state has, by its status: the key of its alert row. */
export const problemOfStatus = Prisma.sql`CASE s.status WHEN 'rejected' THEN 'rejected' WHEN 'unconfirmed' THEN 'unconfirmed' WHEN 'queued' THEN 'send_stopped' ELSE 'checks_stopped' END`;

/** Definer function: only company ids leave it, so each company is read under its RLS. */
export async function listCompaniesWithDueAlerts(now: Date): Promise<Result<readonly CompanyId[], PersistenceUnavailable>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.invoicing_companies_with_due_alerts(${now}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    return failure("list_companies", null, cause);
  }
}

export async function findUnrecordedProblems(companyId: CompanyId, now: Date): Promise<Result<StoredSubmissions, PersistenceUnavailable>> {
  try {
    const rows = await prisma.$queryRaw<TaxSubmissionColumns[]>(Prisma.sql`SELECT ${joinedColumns} FROM "TaxSubmission" s
      JOIN "SaleDocument" d ON d."companyId" = s."companyId" AND d.id = s."saleDocumentId"
      WHERE s."companyId" = ${companyId}::uuid AND ${problemStates} AND ${checkNotRunning(now)}
        AND NOT EXISTS (SELECT 1 FROM "TaxSubmissionAlert" a WHERE a."companyId" = s."companyId" AND a."saleDocumentId" = s."saleDocumentId"
          AND a.problem = ${problemOfStatus})`);
    const submissions: TaxSubmission[] = [];
    for (const row of rows) {
      const submission = taxSubmissionFromRow(row);
      if (submission.success) submissions.push(submission.data);
      else log.error({ event: "invalid_stored_tax_submission", companyId, saleDocumentId: row.saleDocumentId, errorCode: submission.error.code }, "invalid_stored_tax_submission");
    }
    return ok({ submissions, unreadable: rows.length - submissions.length });
  } catch (cause) {
    return failure("find_problems", companyId, cause);
  }
}

/** One `INSERT … ON CONFLICT DO NOTHING`: the primary key keeps one alert per document and problem. */
export async function recordAlerts(companyId: CompanyId, alerts: readonly NewTaxSubmissionAlert[]): Promise<Result<null, PersistenceUnavailable>> {
  try {
    await prisma.taxSubmissionAlert.createMany({ skipDuplicates: true, data: alerts.map((alert) => ({ companyId, saleDocumentId: alert.saleDocumentId,
      problem: alert.cause.kind, reason: alert.cause.reason, startedAt: alert.startedAt, status: "pending" })) });
    return ok(null);
  } catch (cause) {
    return failure("record", companyId, cause);
  }
}

type PendingRow = Readonly<{ saleDocumentId: string; problem: string; reason: string; startedAt: Date; attempts: number; orderId: string; kind: string; series: string; number: bigint | number }>;

export async function findPendingAlerts(companyId: CompanyId, limit: number): Promise<Result<readonly PendingTaxSubmissionAlert[], PersistenceUnavailable>> {
  try {
    const rows = await prisma.$queryRaw<PendingRow[]>(Prisma.sql`SELECT a."saleDocumentId", a.problem, a.reason, a."startedAt", a.attempts, d."orderId", d.kind, d.series, d.number
      FROM "TaxSubmissionAlert" a JOIN "SaleDocument" d ON d."companyId" = a."companyId" AND d.id = a."saleDocumentId"
      WHERE a."companyId" = ${companyId}::uuid AND a.status = 'pending' ORDER BY a."startedAt", a."saleDocumentId" LIMIT ${limit}`);
    return ok(rows.flatMap((row): PendingTaxSubmissionAlert[] => {
      const cause = problemCauseOf(row.problem, row.reason);
      const kind = taxDocumentKinds.find((candidate) => candidate === row.kind);
      if (!cause || !kind) {
        log.error({ event: "invalid_stored_tax_submission", companyId, saleDocumentId: row.saleDocumentId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_tax_submission");
        return [];
      }
      return [{ companyId, saleDocumentId: row.saleDocumentId as SaleDocumentId, cause, startedAt: row.startedAt, attempts: row.attempts,
        orderId: row.orderId as OrderId, kind, series: row.series as Series, number: Number(row.number) as DocumentNumber }];
    }));
  } catch (cause) {
    return failure("find_pending", companyId, cause);
  }
}

export async function settleAlert(alert: PendingTaxSubmissionAlert, next: Readonly<{ status: "pending" | "sent" | "failed"; attempts: number }>): Promise<Result<null, PersistenceUnavailable>> {
  try {
    await prisma.taxSubmissionAlert.updateMany({ where: { companyId: alert.companyId, saleDocumentId: alert.saleDocumentId, problem: alert.cause.kind, status: "pending" },
      data: { status: next.status, attempts: next.attempts } });
    return ok(null);
  } catch (cause) {
    return failure("settle", alert.companyId, cause);
  }
}
