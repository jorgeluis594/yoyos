import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { DocumentNumber, SaleDocumentId, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxDocumentProblemKind } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { NumberedDocument } from "@core/src/features/invoicing/application/check-tax-document";
import type { ListTaxDocumentProblemsDeps, StoredProblemSubmission } from "@core/src/features/invoicing/application/list-tax-document-problems";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { joinedColumns, taxSubmissionFromRow, type TaxSubmissionColumns } from "@core/src/features/invoicing/infrastructure/tax-submission-rows";
import { checkNotRunning, problemOfStatus, problemStates } from "@core/src/features/invoicing/infrastructure/tax-submission-alerts-repository";

/** The reads of the server commands. Every query here runs inside the company's tenant context, except the listing of companies. */

function failure(operation: string, companyId: string | null, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "tax_submission_alert_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "tax_submission_alert_store_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the tax documents" });
}

const logUnreadable = (companyId: string, saleDocumentId: string, errorCode: string) =>
  log.error({ event: "invalid_stored_tax_submission", companyId, saleDocumentId, errorCode }, "invalid_stored_tax_submission");

/** Definer function: only company ids leave it, so each company is read under its RLS. */
export async function listCompaniesWithProblems(now: Date): Promise<Result<readonly CompanyId[], PersistenceUnavailable>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.invoicing_companies_with_tax_document_problems(${now}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    return failure("list_problem_companies", null, cause);
  }
}

const statusOfProblem: Readonly<Record<TaxDocumentProblemKind, string>> = { unconfirmed: "unconfirmed", rejected: "rejected", checks_stopped: "issued", send_stopped: "queued" };

type ProblemRow = TaxSubmissionColumns & Readonly<{ lastCheckedAt: Date | null; alertStartedAt: Date | null }>;

/** The limit on `rejectedAt` keeps a rejected row without it, so that row is read and counted as unreadable. */
export const findProblemSubmissions: ListTaxDocumentProblemsDeps["findProblemSubmissions"] = async (companyId, filters, now) => {
  try {
    const rows = await prisma.$queryRaw<ProblemRow[]>(Prisma.sql`SELECT ${joinedColumns}, s."lastCheckedAt", a."startedAt" AS "alertStartedAt" FROM "TaxSubmission" s
      JOIN "SaleDocument" d ON d."companyId" = s."companyId" AND d.id = s."saleDocumentId"
      LEFT JOIN "TaxSubmissionAlert" a ON a."companyId" = s."companyId" AND a."saleDocumentId" = s."saleDocumentId" AND a.problem = ${problemOfStatus}
      WHERE s."companyId" = ${companyId}::uuid AND ${problemStates} AND ${checkNotRunning(now)}
        AND (s.status <> 'rejected' OR s."rejectedAt" IS NULL OR s."rejectedAt" >= ${filters.rejectedSince}::timestamptz)
        ${filters.problem ? Prisma.sql`AND s.status = ${statusOfProblem[filters.problem]}` : Prisma.empty}`);
    const submissions: StoredProblemSubmission[] = [];
    for (const row of rows) {
      const submission = taxSubmissionFromRow(row);
      if (submission.success) submissions.push({ submission: submission.data, lastCheckedAt: row.lastCheckedAt, alertStartedAt: row.alertStartedAt });
      else logUnreadable(companyId, row.saleDocumentId, submission.error.code);
    }
    return ok({ submissions, unreadable: rows.length - submissions.length });
  } catch (cause) {
    return failure("find_listed_problems", companyId, cause);
  }
};

type NumberedRow = Omit<TaxSubmissionColumns, "saleDocumentId"> & Readonly<{ documentId: string; saleDocumentId: string | null }>;

/** By the company, series and number: the unique index of a document. */
export async function findSubmissionByNumber(companyId: CompanyId, series: Series, number: DocumentNumber): Promise<Result<NumberedDocument | null, PersistenceUnavailable | InvalidStoredData>> {
  try {
    const [row] = await prisma.$queryRaw<NumberedRow[]>(Prisma.sql`SELECT d.id AS "documentId", ${joinedColumns} FROM "SaleDocument" d
      LEFT JOIN "TaxSubmission" s ON s."companyId" = d."companyId" AND s."saleDocumentId" = d.id
      WHERE d."companyId" = ${companyId}::uuid AND d.series = ${series} AND d.number = ${BigInt(number)}`);
    if (!row) return ok(null);
    if (row.saleDocumentId === null) return ok({ kind: "not_checkable", saleDocumentId: row.documentId as SaleDocumentId });
    const submission = taxSubmissionFromRow({ ...row, saleDocumentId: row.saleDocumentId });
    if (!submission.success) {
      logUnreadable(companyId, row.saleDocumentId, submission.error.code);
      return submission;
    }
    return ok({ kind: "submission", submission: submission.data });
  } catch (cause) {
    return failure("find_by_number", companyId, cause);
  }
}
