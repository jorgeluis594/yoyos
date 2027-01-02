import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { DiscountUsage, DiscountUsageError, DiscountUsageInput } from "@core/src/features/orders/application/count-orders-by-discount";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { visibleOrder } from "@core/src/features/orders/infrastructure/order-visibility";

const usageRows = z.array(z.strictObject({ id: z.uuid(), orders: z.number().int().min(0) }));

/**
 * A promotion counts on an order when it set the price of some line: the line keeps it, without a manual discount (stored only when it
 * won), and charges below the regular price.
 */
const promotionUsageSql = (ids: readonly string[], companyId: CompanyId) => Prisma.sql`
  SELECT i."discounts"->'promotion'->>'id' AS "id", count(DISTINCT i."orderId")::int AS "orders"
  FROM "OrderItem" i
  JOIN "Order" o ON o."companyId" = i."companyId" AND o."id" = i."orderId"
  WHERE i."companyId" = ${companyId}::uuid AND i."discounts" IS NOT NULL
    AND i."discounts"->>'manual' IS NULL AND i."unitPrice" < i."regularUnitPrice"
    AND i."discounts"->'promotion'->>'id' IN (${Prisma.join([...ids])})
    AND NOT o."cancelled" AND ${visibleOrder}
  GROUP BY 1`;

const freeDeliveryUsageSql = (ids: readonly string[], companyId: CompanyId) => Prisma.sql`
  SELECT o."freeDelivery"->>'id' AS "id", count(*)::int AS "orders"
  FROM "Order" o
  WHERE o."companyId" = ${companyId}::uuid AND o."freeDelivery" IS NOT NULL AND o."freeDelivery"->>'id' IN (${Prisma.join([...ids])})
    AND NOT o."cancelled" AND ${visibleOrder}
  GROUP BY 1`;

export async function readDiscountUsage(input: DiscountUsageInput, companyId: CompanyId): Promise<Result<DiscountUsage, DiscountUsageError>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  const operation = "count_discount_orders";
  const failed = (errorCode: DiscountUsageError["code"], cause?: unknown) => {
    log.error({ event: "unable_to_count_discount_orders", companyId, operation, errorCode, err: cause }, "unable_to_count_discount_orders");
    return err<DiscountUsageError>({ code: errorCode, message: "Unable to count the orders of the discounts" });
  };
  const count = async (ids: readonly string[], sql: (ids: readonly string[], companyId: CompanyId) => Prisma.Sql) =>
    ids.length === 0 ? [] : prisma.$queryRaw<unknown[]>(sql(ids, companyId));
  let rows: readonly [unknown[], unknown[]];
  try {
    rows = await Promise.all([count(input.promotionIds, promotionUsageSql), count(input.freeDeliveryIds, freeDeliveryUsageSql)]);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return failed("PERSISTENCE_UNAVAILABLE", cause);
  }
  const [promotions, freeDeliveries] = [usageRows.safeParse(rows[0]), usageRows.safeParse(rows[1])];
  if (!promotions.success || !freeDeliveries.success) return failed("INVALID_STORED_DATA");
  const byId = (found: z.infer<typeof usageRows>) => new Map(found.map((row) => [row.id, row.orders]));
  return ok({ promotions: byId(promotions.data), freeDeliveries: byId(freeDeliveries.data) });
}
