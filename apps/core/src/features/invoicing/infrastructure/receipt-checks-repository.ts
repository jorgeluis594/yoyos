import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { Receipt, ReceiptId, UnconfirmedReceipt } from "@core/src/features/invoicing/domain/receipt";
import type { ClaimedReceipt } from "@core/src/features/invoicing/application/check-receipt";
import type { ReceiptChange } from "@core/src/features/invoicing/application/receipt-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { outcomeColumns, receiptFromRow } from "@core/src/features/invoicing/infrastructure/receipt-rows";

const unavailable = (): PersistenceUnavailable => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to check electronic receipts" });

function failure(operation: string, companyId: string | null, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "electronic_receipt_check_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_check_store_failed");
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

/** The receipt's columns without `document`, which a check never needs, and without the lease. */
const returned = Prisma.sql`id, "companyId", "orderId", "receiptKind", series, number, status, "requestedAt", "issuedAt", "unconfirmedAt", "rejectedAt", "amountsCheck", "nextCheckAt",
  "xmlStoredAt", "lastSentAt", "overdueLoggedAt", "pdfSource", provider, "taxAuthorityStatus", "taxAuthorityCode", "taxAuthorityDescription", "rejectionReason", "providerMessage", "taxableAmount", "taxAmount", "totalAmount", currency`;

type ClaimedRow = Parameters<typeof receiptFromRow>[0];

function claimedReceipt(row: ClaimedRow): Result<ClaimedReceipt, InvalidStoredData> {
  const receipt = receiptFromRow(row);
  if (!receipt.success) log.error({ event: "invalid_stored_electronic_receipt", companyId: row.companyId, receiptId: row.id, errorCode: "INVALID_STORED_DATA" }, "invalid_stored_electronic_receipt");
  return receipt;
}

/**
 * Claims the earliest due, unclaimed receipt of the company in one statement (`FOR UPDATE SKIP LOCKED` inside), so overlapping runs never wait on each other.
 * `"companyId"` is repeated in the inner select so it is a plain range on the `(companyId, nextCheckAt)` index. The lease boundary matches the definer function (`<=`).
 */
export async function claimNextDueReceipt(companyId: CompanyId, now: Date, leaseUntil: Date): Promise<Result<ClaimedReceipt | null, PersistenceUnavailable | InvalidStoredData>> {
  try {
    const rows = await prisma.$queryRaw<ClaimedRow[]>(Prisma.sql`UPDATE "ElectronicReceipt" SET "checkClaimedUntil" = ${leaseUntil}::timestamptz
      WHERE "companyId" = ${companyId}::uuid AND id = (SELECT id FROM "ElectronicReceipt" WHERE "companyId" = ${companyId}::uuid AND "nextCheckAt" IS NOT NULL AND "nextCheckAt" <= ${now}::timestamptz
        AND ("checkClaimedUntil" IS NULL OR "checkClaimedUntil" <= ${now}::timestamptz) ORDER BY "nextCheckAt", id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING ${returned}`);
    return rows[0] ? claimedReceipt(rows[0]) : ok(null);
  } catch (cause) {
    return failure("claim_next", companyId, cause);
  }
}

/** The event handler's claim: one UPDATE on the primary key that takes the lease only while the receipt is `queued` and unclaimed, so the handler and the cron never both send it. `null` when it cannot be claimed. */
export async function claimQueuedReceipt(receiptId: ReceiptId, now: Date, leaseUntil: Date): Promise<Result<ClaimedReceipt | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<ClaimedRow[]>(Prisma.sql`UPDATE "ElectronicReceipt" SET "checkClaimedUntil" = ${leaseUntil}::timestamptz
      WHERE "companyId" = ${companyId}::uuid AND id = ${receiptId}::uuid AND status = 'queued'
        AND ("checkClaimedUntil" IS NULL OR "checkClaimedUntil" <= ${now}::timestamptz) RETURNING ${returned}`);
    return rows[0] ? claimedReceipt(rows[0]) : ok(null);
  } catch (cause) {
    return failure("claim_queued", companyId, cause);
  }
}

/**
 * The send's first write, its own statement: queued becomes unconfirmed with the send time, keeping the claim. False when the row is no longer queued.
 * From here on the row says «a send may have reached the provider», so a lost verdict is looked up, never resent.
 */
export async function markSending(sending: UnconfirmedReceipt): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const updated = await prisma.electronicReceipt.updateMany({ where: { id: sending.id, companyId, status: "queued" },
      data: { status: "unconfirmed", lastSentAt: sending.lastSentAt, unconfirmedAt: sending.unconfirmedAt } });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("mark_sending", companyId, cause);
  }
}

/** Comprobar ahora: claims one receipt of the order, due or not, unless a live lease exists. `"claimed_elsewhere"` when it exists but another check holds it, `null` when it does not exist for this order. */
export async function claimReceipt(receiptId: ReceiptId, orderId: OrderId, now: Date, leaseUntil: Date): Promise<Result<ClaimedReceipt | "claimed_elsewhere" | null, PersistenceUnavailable | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<ClaimedRow[]>(Prisma.sql`UPDATE "ElectronicReceipt" SET "checkClaimedUntil" = ${leaseUntil}::timestamptz
      WHERE "companyId" = ${companyId}::uuid AND id = ${receiptId}::uuid AND "orderId" = ${orderId}::uuid
        AND ("checkClaimedUntil" IS NULL OR "checkClaimedUntil" <= ${now}::timestamptz) RETURNING ${returned}`);
    if (rows[0]) return claimedReceipt(rows[0]);
    const existing = await prisma.electronicReceipt.findFirst({ where: { id: receiptId, companyId, orderId }, select: { id: true } });
    return ok(existing ? "claimed_elsewhere" : null);
  } catch (cause) {
    return failure("claim", companyId, cause);
  }
}

/** The columns a check owns. The XML copy's (`xmlStoredAt`, `amountsCheck`, the reconciled amounts) belong to the write that inserts the copy: a check holds only a snapshot taken before its lookup. */
const copyColumns = new Set(["xmlStoredAt", "amountsCheck", "taxableAmount", "taxAmount", "totalAmount", "checkClaimedUntil"]);
function checkColumns(receipt: Receipt) {
  return Object.fromEntries(Object.entries(outcomeColumns(receipt)).filter(([column]) => !copyColumns.has(column)));
}

/**
 * The check's conditional write: only while the stored status is one of `expected`; it writes the check's columns and `nextCheckAt`, and clears the claim unless `keepClaim`
 * (the XML step is still to run). False when someone else already moved the receipt.
 */
export async function saveCheckResult(change: ReceiptChange, options: Readonly<{ keepClaim: boolean }> = { keepClaim: false }): Promise<Result<boolean, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const updated = await prisma.electronicReceipt.updateMany({ where: { id: change.receipt.id, companyId, status: { in: [...change.expected] }, ...change.sentAt === undefined ? {} : { lastSentAt: change.sentAt } },
      data: { ...checkColumns(change.receipt as Receipt), ...options.keepClaim ? {} : { checkClaimedUntil: null } } });
    return ok(updated.count === 1);
  } catch (cause) {
    return failure("save_check_result", companyId, cause);
  }
}

/** Clears the claim and sets the next check (`null` ends the checks). */
export async function deferCheck(receiptId: ReceiptId, nextCheckAt: Date | null): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    await prisma.electronicReceipt.updateMany({ where: { id: receiptId, companyId }, data: { nextCheckAt, checkClaimedUntil: null } });
    return ok(null);
  } catch (cause) {
    return failure("defer_check", companyId, cause);
  }
}

/** Clears the claim only: the check's own write already set the schedule. */
export async function releaseClaim(receiptId: ReceiptId): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    await prisma.electronicReceipt.updateMany({ where: { id: receiptId, companyId }, data: { checkClaimedUntil: null } });
    return ok(null);
  } catch (cause) {
    return failure("release_claim", companyId, cause);
  }
}
