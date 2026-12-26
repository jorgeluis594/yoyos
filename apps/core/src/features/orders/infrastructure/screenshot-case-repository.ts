import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";
import { screenshotCaseJson, type ScreenshotCase, type ScreenshotCaseDecision, type ScreenshotCountRow, type StoredScreenshotCase } from "@core/src/features/orders/domain/screenshot-case";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type ReportTimeout = Readonly<{ code: "REPORT_TIMEOUT"; message: string }>;

const json = (value: unknown) => JSON.stringify(value);

/**
 * Inserts the case of a message once: a re-run after a crash keeps the first. Every JSON column is parsed through its strict schema before it is written.
 */
export async function insertScreenshotCase(value: ScreenshotCase): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  const calls = screenshotCaseJson.calls.safeParse(value.calls);
  const candidates = screenshotCaseJson.candidates.safeParse(value.candidates);
  const choice = value.choice === null ? null : screenshotCaseJson.choice.safeParse(value.choice);
  const box = value.box === null ? null : screenshotCaseJson.box.safeParse(value.box);
  if (!calls.success || !candidates.success || (choice && !choice.success) || (box && !box.success)) return err({ code: "INVALID_STORED_DATA", message: "Invalid screenshot case" });
  try {
    await prisma.$executeRaw`INSERT INTO "ScreenshotCase" ("companyId", "messageId", "chatId", "orderId", "pendingId", "decision", "chosenProductId", "confidence", "choice", "box",
        "locatedTags", "candidates", "calls", "costUsd", "durationMs", "taxonomyVersion", "messageAt", "expiresAt")
      VALUES (${companyId}::uuid, ${value.messageId}::uuid, ${value.chatId}::uuid, ${value.orderId}::uuid, ${value.pendingId}::uuid, ${value.decision}::"ScreenshotCaseDecision",
        ${value.chosenProductId}::uuid, ${value.confidence}, ${choice?.success ? json(choice.data) : null}::jsonb, ${box?.success ? json(box.data) : null}::jsonb,
        ${[...value.locatedTags]}::text[], ${json(candidates.data)}::jsonb, ${json(calls.data)}::jsonb, ${value.costUsd}, ${value.durationMs}, ${value.taxonomyVersion},
        ${value.messageAt}::timestamptz, ${value.expiresAt}::timestamptz)
      ON CONFLICT ("companyId", "messageId") DO NOTHING`;
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the screenshot case" });
  }
}

/** The product a later message gave to the case's doubt; the first answer stays. Runs in the reader transaction, under the chat's locks. */
export async function recordResolvedProduct(pendingId: ChatPendingId, productId: ProductId): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`UPDATE "ScreenshotCase" SET "resolvedProductId" = ${productId}::uuid
      WHERE "companyId" = ${companyId}::uuid AND "pendingId" = ${pendingId}::uuid AND "resolvedProductId" IS NULL`;
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_record_case_resolution", cause, "Unable to record the case resolution");
  }
}

/**
 * The right product of a corrected case of the order: the single new product of an edit or review. Only a sure pick whose message's `added` change row
 * was removed or undone, and only while it has no right product yet. Runs after the edit's verdicts are set, under the order lock.
 */
export async function recordCorrectedProduct(orderId: OrderId, productId: ProductId): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  try {
    await prisma.$executeRaw`UPDATE "ScreenshotCase" c SET "correctedProductId" = ${productId}::uuid
      WHERE c."companyId" = ${companyId}::uuid AND c."orderId" = ${orderId}::uuid AND c."correctedProductId" IS NULL AND c."decision" = 'chosen'
        AND EXISTS (SELECT 1 FROM "OrderItemChange" ch WHERE ch."companyId" = ${companyId}::uuid AND ch."messageId" = c."messageId" AND ch."orderId" = ${orderId}::uuid
          AND ch."resolutionId" IS NULL AND ch."kind" = 'added' AND ch."verdict" IN ('removed', 'undone'))`;
    return ok(null);
  } catch (cause) {
    return unavailable("unable_to_record_case_correction", cause, "Unable to record the case correction");
  }
}

function unavailable(event: string, cause: unknown, message: string): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, message);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message });
}

/** Part of the audited trace read: the cases of the requested messages, parsed through their strict schemas. */
export async function findScreenshotCases(messageIds: readonly ChatMessageId[]): Promise<Result<readonly StoredScreenshotCase[], PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.screenshotCase.findMany({ where: { companyId, messageId: { in: [...messageIds] } }, orderBy: { messageAt: "asc" } });
    const cases: StoredScreenshotCase[] = [];
    for (const row of rows) {
      const calls = screenshotCaseJson.calls.safeParse(row.calls);
      const candidates = screenshotCaseJson.candidates.safeParse(row.candidates);
      const choice = row.choice === null ? null : screenshotCaseJson.choice.safeParse(row.choice);
      const box = row.box === null ? null : screenshotCaseJson.box.safeParse(row.box);
      if (!calls.success || !candidates.success || (choice && !choice.success) || (box && !box.success)) {
        log.error({ event: "invalid_stored_screenshot_case", messageId: row.messageId }, "invalid_stored_screenshot_case");
        return err({ code: "INVALID_STORED_DATA", message: "Invalid stored screenshot case" });
      }
      cases.push({ messageId: row.messageId as ChatMessageId, chatId: row.chatId as ChatId, orderId: row.orderId as OrderId | null, pendingId: row.pendingId as ChatPendingId | null,
        decision: row.decision, chosenProductId: row.chosenProductId as ProductId | null, confidence: row.confidence === null ? null : row.confidence.toNumber(),
        choice: choice?.success ? choice.data : null, box: box?.success ? box.data : null, locatedTags: row.locatedTags, candidates: candidates.data, calls: calls.data,
        costUsd: row.costUsd === null ? null : row.costUsd.toNumber(), durationMs: row.durationMs, taxonomyVersion: row.taxonomyVersion, messageAt: row.messageAt, expiresAt: row.expiresAt,
        resolvedProductId: row.resolvedProductId as ProductId | null, correctedProductId: row.correctedProductId as ProductId | null });
    }
    return ok(cases);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_screenshot_cases", companyId, err: cause }, "unable_to_read_screenshot_cases");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read screenshot cases" });
  }
}

/** Definer function: returns only company ids, so each delete still runs under RLS. */
export async function listCompaniesWithExpiredScreenshotCases(cutoff: Date): Promise<Result<readonly CompanyId[], PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.companies_with_expired_screenshot_cases(${cutoff}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to list companies with expired screenshot cases" });
  }
}

/** One batch of the company's expired cases through `("companyId", "expiresAt")`. */
export async function deleteExpiredScreenshotCases(companyId: CompanyId, cutoff: Date, limit: number): Promise<Result<number, PersistenceError>> {
  requireActiveTransaction(companyId);
  try {
    const deleted = await prisma.$executeRaw`DELETE FROM "ScreenshotCase" WHERE "companyId" = ${companyId}::uuid AND "messageId" IN (
        SELECT "messageId" FROM "ScreenshotCase" WHERE "companyId" = ${companyId}::uuid AND "expiresAt" < ${cutoff}::timestamptz ORDER BY "expiresAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)`;
    return ok(deleted);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_delete_screenshot_cases", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to delete screenshot cases");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to delete screenshot cases" });
  }
}

/** A `numeric` column arrives as a Decimal object; its text is the exact value. */
const decimal = z.custom<{ toString(): string }>((value) => typeof value === "string" || typeof value === "number" || (typeof value === "object" && value !== null)).transform((value) => Number(value.toString()));
const countedRowSchema = z.object({
  decision: z.enum(["chosen", "between", "none", "several", "not_product", "failed"]),
  verdict: z.enum(["kept", "quantity_changed", "removed", "undone", "not_reviewed"]).nullable(),
  resolved: z.boolean(),
  below_threshold_band: decimal.nullable(),
  cases: z.bigint(),
  cost_usd: decimal.nullable(),
  duration_ms: z.bigint().nullable(),
});

/**
 * Reads the SECURITY DEFINER aggregate with its own statement timeout (transaction-local); Prisma's timer outlasts it so the database limit fires first.
 * `company` null counts every company; the aggregate returns groups, never one row per case.
 */
export async function countScreenshotCases(since: Date, until: Date, company: string | null, statementTimeoutMs: number): Promise<Result<readonly ScreenshotCountRow[], PersistenceError | ReportTimeout>> {
  try {
    const rows = await systemPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('statement_timeout', ${`${statementTimeoutMs}ms`}, true)`;
      return tx.$queryRaw<unknown[]>`SELECT decision, verdict, resolved, below_threshold_band, cases, cost_usd, duration_ms
        FROM public.screenshot_case_counts(${since}::timestamptz, ${until}::timestamptz, ${company}::uuid)`;
    }, { timeout: statementTimeoutMs + 5000, maxWait: 5000 });
    return ok(z.array(countedRowSchema).parse(rows).map((row) => ({ decision: row.decision as ScreenshotCaseDecision, verdict: row.verdict, resolved: row.resolved,
      band: row.below_threshold_band, cases: Number(row.cases), costUsdSum: row.cost_usd,
      durationMsSum: Number(row.duration_ms ?? 0) })));
  } catch (cause) {
    if (isStatementTimeout(cause)) return err({ code: "REPORT_TIMEOUT", message: "The screenshot case report took too long" });
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_count_screenshot_cases", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to count screenshot cases");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to count screenshot cases" });
  }
}

const isStatementTimeout = (cause: unknown) => /statement timeout|57014/i.test(String((cause as { message?: string; code?: string })?.message ?? "") + String((cause as { code?: string })?.code ?? ""));
