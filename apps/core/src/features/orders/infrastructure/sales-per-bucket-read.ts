import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { visibleOrder } from "@core/src/features/orders/infrastructure/order-visibility";

export type OrderReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

const countRow = z.record(z.string(), z.number().int().nonnegative());

/**
 * Per bucket [bounds[i], bounds[i+1]), the company's visible, not cancelled orders created in it («Venta», as the assistants define it):
 * a dense array of length `bounds.length − 1`. One statement with one `count(*) FILTER` per bucket over the whole range, so the answer is at most
 * as many counts as buckets whatever the volume. Every bound is an untyped parameter, never cast: `Order.createdAt` is a UTC `timestamp`, a cast through the session
 * zone would shift the buckets, and under the forced RLS policy a `::timestamptz` comparison loses the index `(companyId, createdAt, id)`.
 */
export async function countSalesPerBucket(bounds: readonly Date[]): Promise<Result<readonly number[], OrderReadError>> {
  const buckets = bounds.length - 1;
  if (buckets < 1) return ok([]);
  const columns = Array.from({ length: buckets }, (_, i) => Prisma.sql`(count(*) FILTER (WHERE o."createdAt" >= ${bounds[i]!} AND o."createdAt" < ${bounds[i + 1]!}))::int AS ${Prisma.raw(`"b${i}"`)}`);
  try {
    const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
      SELECT ${Prisma.join(columns)}
      FROM "Order" o
      WHERE o."companyId" = ${getCompanyId()}::uuid AND NOT o.cancelled AND ${visibleOrder}
        AND o."createdAt" >= ${bounds[0]!} AND o."createdAt" < ${bounds[buckets]!}`);
    const parsed = z.tuple([countRow]).safeParse(rows);
    const counts = parsed.success ? Array.from({ length: buckets }, (_, i) => parsed.data[0][`b${i}`]) : [];
    return counts.length === buckets && counts.every((count) => count !== undefined) ? ok(counts as number[]) : err({ code: "INVALID_STORED_DATA", message: "Invalid sales count" });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to count sales" });
  }
}
