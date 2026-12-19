import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isStatementTimeout } from "@core/src/shared/infrastructure/statement-timeout";
import { isTransactionStartTimeout } from "@core/src/features/products/infrastructure/text-candidates";
import type { TagCountRows } from "@core/src/features/products/application/find-tag-vocabulary";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

const rowSchema = z.object({ id: z.string(), products: z.coerce.number().int().min(0) });

/**
 * The statement of the vocabulary: the tags of the company's offered products (active, not hidden, with an active variant) with how many such
 * products have each, most common first. `"companyId"` is written on both tables so the `ProductTag` index serves it under forced RLS.
 */
export function offeredTagCountsQuery(companyId: string, limit: number) {
  return Prisma.sql`
    SELECT pt."taxonomyId" AS id, count(DISTINCT pt."productId")::int AS products
    FROM "ProductTag" pt
    JOIN "Product" p ON p."companyId" = pt."companyId" AND p.id = pt."productId"
    WHERE pt."companyId" = ${companyId}::uuid AND p."companyId" = ${companyId}::uuid AND p.status = 'active' AND NOT p.hidden
      AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active')
    GROUP BY pt."taxonomyId"
    ORDER BY products DESC, pt."taxonomyId"
    LIMIT ${limit}`;
}

/**
 * The tag counts within `timeoutMs` for the whole call: the transaction waits at most that long for a connection and the statement gets a
 * local `statement_timeout` of it. Running out of the budget is a result (`timedOut`), never an error and never a query left running.
 * Call it outside any transaction: inside one, `maxWait` is ignored.
 */
export async function readOfferedTagCounts(limit: number, timeoutMs: number): Promise<Result<TagCountRows, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    const rows = await withinTransaction(async () => ok(await prisma.$queryRaw<unknown[]>(offeredTagCountsQuery(companyId, limit))), { statementTimeoutMs: timeoutMs, maxWait: timeoutMs });
    const parsed = z.array(rowSchema).safeParse(rows.data);
    if (!parsed.success) {
      log.error({ event: "unable_to_read_tag_vocabulary", companyId, errorCode: "PERSISTENCE_UNAVAILABLE" }, "unable_to_read_tag_vocabulary");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    }
    return ok({ rows: parsed.data, timedOut: false });
  } catch (cause) {
    if (isStatementTimeout(cause) || isTransactionStartTimeout(cause)) return ok({ rows: [], timedOut: true });
    if (!(cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError)) throw cause;
    log.error({ event: "unable_to_read_tag_vocabulary", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_tag_vocabulary");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
  }
}
