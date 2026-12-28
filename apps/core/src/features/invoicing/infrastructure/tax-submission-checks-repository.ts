import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { TaxSubmission, UnconfirmedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { ClaimedTaxSubmission } from "@core/src/features/invoicing/application/check-tax-submission";
import type { TaxSubmissionChange } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { joinedColumns, outcomeColumns, taxSubmissionFromRow } from "@core/src/features/invoicing/infrastructure/tax-submission-rows";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to check electronic submissions" });

function failure(operation: string, companyId: string | null, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "tax_submission_check_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "tax_submission_check_store_failed");
  return err(unavailable());
}

/** Definer function: only company ids leave it, so each check runs under RLS. The predicate is the claim's: `nextCheckAt <= now` and no live lease (`checkClaimedUntil <= now` is free). */
export async function listCompaniesWithDueChecks(now: Date): Promise<Result<readonly CompanyId[], PersistenceUnavailable>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.invoicing_companies_with_due_checks(${now}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    return failure("list_companies", null, cause);
  }
}

/** The submission's columns and the few columns of its document a send or a check reads, without `document` and without the lease. */
const returned = joinedColumns;

type ClaimedRow = Parameters<typeof taxSubmissionFromRow>[0];

function claimedTaxSubmission(row: ClaimedRow): Result<ClaimedTaxSubmission, InvalidStoredData> {
  const submission = taxSubmissionFromRow(row);
  if (!submission.success) log.error({ event: "invalid_stored_tax_submission", companyId: row.companyId, saleDocumentId: row.saleDocumentId, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_tax_submission");
  return submission;
}

/** A check's claim also records when an unsettled submission was last looked up. */
const claimSet = (now: Date, leaseUntil: Date) => Prisma.sql`"checkClaimedUntil" = ${leaseUntil}::timestamptz,
  "lastCheckedAt" = CASE WHEN s.status IN ('unconfirmed', 'issued') THEN ${now}::timestamptz ELSE s."lastCheckedAt" END`;

/**
 * Claims the earliest due, unclaimed submission of the company in one statement (`FOR UPDATE SKIP LOCKED` inside), so overlapping runs never wait on each other.
 * `"companyId"` is repeated in the inner select so it is a plain range on the `(companyId, nextCheckAt)` index. The lease boundary matches the definer function (`<=`).
 */
export async function claimNextDueTaxSubmission(companyId: CompanyId, now: Date, leaseUntil: Date): Promise<Result<ClaimedTaxSubmission | null, PersistenceUnavailable | InvalidStoredData>> {
  try {
    const rows = await prisma.$queryRaw<ClaimedRow[]>(Prisma.sql`UPDATE "TaxSubmission" s SET ${claimSet(now, leaseUntil)} FROM "SaleDocument" d
      WHERE d."companyId" = s."companyId" AND d.id = s."saleDocumentId" AND s."companyId" = ${companyId}::uuid AND s."saleDocumentId" = (SELECT "saleDocumentId" FROM "TaxSubmission"
        WHERE "companyId" = ${companyId}::uuid AND "nextCheckAt" IS NOT NULL AND "nextCheckAt" <= ${now}::timestamptz
        AND ("checkClaimedUntil" IS NULL OR "checkClaimedUntil" <= ${now}::timestamptz) ORDER BY "nextCheckAt", "saleDocumentId" LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING ${returned}`);
    return rows[0] ? claimedTaxSubmission(rows[0]) : ok(null);
  } catch (cause) {
    return failure("claim_next", companyId, cause);
  }
}

/** The event handler's claim: one UPDATE on the primary key that takes the lease only while the submission is `queued` and unclaimed, so the handler and the cron never both send it. `null` when it cannot be claimed. */
export async function claimQueuedTaxSubmission(saleDocumentId: SaleDocumentId, now: Date, leaseUntil: Date): Promise<Result<ClaimedTaxSubmission | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<ClaimedRow[]>(Prisma.sql`UPDATE "TaxSubmission" s SET "checkClaimedUntil" = ${leaseUntil}::timestamptz FROM "SaleDocument" d
      WHERE d."companyId" = s."companyId" AND d.id = s."saleDocumentId" AND s."companyId" = ${companyId}::uuid AND s."saleDocumentId" = ${saleDocumentId}::uuid AND s.status = 'queued'
        AND (s."checkClaimedUntil" IS NULL OR s."checkClaimedUntil" <= ${now}::timestamptz) RETURNING ${returned}`);
    return rows[0] ? claimedTaxSubmission(rows[0]) : ok(null);
  } catch (cause) {
    return failure("claim_queued", companyId, cause);
  }
}

/**
 * The send's first write, its own statement: queued becomes unconfirmed with the send time, keeping the claim. False when the row is no longer queued.
 * From here on the row says «a send may have reached the provider», so a lost verdict is looked up, never resent.
 */
export async function markSending(sending: UnconfirmedTaxSubmission): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const updated = await prisma.taxSubmission.updateMany({ where: { saleDocumentId: sending.saleDocumentId, companyId, status: "queued" },
      data: { status: "unconfirmed", lastSentAt: sending.lastSentAt, unconfirmedAt: sending.unconfirmedAt, failureReason: null } });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("mark_sending", companyId, cause);
  }
}

/** Comprobar ahora: claims one submission of the order, due or not, unless a live lease exists. `"claimed_elsewhere"` when it exists but another check holds it, `null` when it does not exist for this order. */
export async function claimTaxSubmission(saleDocumentId: SaleDocumentId, orderId: OrderId, now: Date, leaseUntil: Date): Promise<Result<ClaimedTaxSubmission | "claimed_elsewhere" | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<ClaimedRow[]>(Prisma.sql`UPDATE "TaxSubmission" s SET ${claimSet(now, leaseUntil)} FROM "SaleDocument" d
      WHERE d."companyId" = s."companyId" AND d.id = s."saleDocumentId" AND s."companyId" = ${companyId}::uuid AND s."saleDocumentId" = ${saleDocumentId}::uuid AND d."orderId" = ${orderId}::uuid
        AND (s."checkClaimedUntil" IS NULL OR s."checkClaimedUntil" <= ${now}::timestamptz) RETURNING ${returned}`);
    if (rows[0]) return claimedTaxSubmission(rows[0]);
    const existing = await prisma.saleDocument.findFirst({ where: { id: saleDocumentId, companyId, orderId }, select: { id: true } });
    return ok(existing ? "claimed_elsewhere" : null);
  } catch (cause) {
    return failure("claim", companyId, cause);
  }
}

/** The columns a check owns. The XML copy's (`xmlStoredAt`, `amountsCheck`, the reconciled amounts) belong to the write that inserts the copy: a check holds only a snapshot taken before its lookup. */
const copyColumns = new Set(["xmlStoredAt", "amountsCheck", "checkClaimedUntil"]);
function checkColumns(submission: TaxSubmission) {
  return Object.fromEntries(Object.entries(outcomeColumns(submission)).filter(([column]) => !copyColumns.has(column)));
}

/**
 * The check's conditional write: only while the stored status is one of `expected`; it writes the check's columns and `nextCheckAt`, and clears the claim unless `keepClaim`
 * (the XML step is still to run). False when someone else already moved the submission.
 */
export async function saveCheckResult(change: TaxSubmissionChange, options: Readonly<{ keepClaim: boolean }> = { keepClaim: false }): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const updated = await prisma.taxSubmission.updateMany({ where: { saleDocumentId: change.submission.saleDocumentId, companyId, status: { in: [...change.expected] }, ...change.sentAt === undefined ? {} : { lastSentAt: change.sentAt } },
      data: { ...checkColumns(change.submission as TaxSubmission), ...options.keepClaim ? {} : { checkClaimedUntil: null } } });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("save_check_result", companyId, cause);
  }
}

/** Clears the claim and sets the next check (`null` ends the checks). */
export async function deferCheck(saleDocumentId: SaleDocumentId, nextCheckAt: Date | null): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    await prisma.taxSubmission.updateMany({ where: { saleDocumentId, companyId }, data: { nextCheckAt, checkClaimedUntil: null } });
    return ok(null);
  } catch (cause) {
    return failure("defer_check", companyId, cause);
  }
}

/** Clears the claim only: the check's own write already set the schedule. */
export async function releaseClaim(saleDocumentId: SaleDocumentId): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    await prisma.taxSubmission.updateMany({ where: { saleDocumentId, companyId }, data: { checkClaimedUntil: null } });
    return ok(null);
  } catch (cause) {
    return failure("release_claim", companyId, cause);
  }
}
