import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState, type FreeDeliveryTerms, type Promotion } from "@shared/discounts";
import { salesCalendarDay } from "@shared/orders-date";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ProductId } from "@core/src/features/products/domain/product";
import { freeDeliveryRowSchema, promotionRowSchema, sellerCapRowSchema, toFreeDelivery, toPromotion } from "@core/src/features/discounts/infrastructure/discount-rows";

export type ActiveDiscountsError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

async function read<T>(operation: string, query: () => Promise<Result<T, ActiveDiscountsError>>): Promise<Result<T, ActiveDiscountsError>> {
  try {
    return await query();
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_discounts", companyId: getCompanyId(), operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_discounts");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read discounts" });
  }
}

function invalidStored(operation: string): Result<never, ActiveDiscountsError> {
  log.error({ event: "unable_to_read_discounts", companyId: getCompanyId(), operation, errorCode: "INVALID_STORED_DATA" }, "unable_to_read_discounts");
  return err({ code: "INVALID_STORED_DATA", message: "Unable to read discounts" });
}

/**
 * The promotions active today for each of these products, all in one query. Products without one have no entry.
 * The SQL only leaves out what already ended or is off; `discountState` decides on every row read.
 */
export function readActivePromotions(productIds: readonly ProductId[], now = new Date()): Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, ActiveDiscountsError>> {
  const operation = "active_promotions";
  if (productIds.length === 0) return Promise.resolve(ok(new Map()));
  return read(operation, async () => {
    const today = salesCalendarDay(now);
    const rows = await prisma.$queryRaw<unknown[]>`
      SELECT link."productId", p."id", p."name", p."percent", p."amount"::text AS "amount", p."currency",
        to_char(p."startsOn", 'YYYY-MM-DD') AS "startsOn", to_char(p."endsOn", 'YYYY-MM-DD') AS "endsOn", p."switchedOff"
      FROM "ProductPromotionProduct" link
      JOIN "ProductPromotion" p ON p."companyId" = link."companyId" AND p."id" = link."promotionId"
      WHERE link."productId" IN (${Prisma.join(productIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND NOT p."switchedOff" AND p."endsOn" >= ${today}::date
      ORDER BY p."createdAt", p."id"`;
    const found = new Map<ProductId, Promotion[]>();
    for (const row of rows) {
      const parsed = promotionRowSchema.safeParse(row);
      if (!parsed.success) return invalidStored(operation);
      const { promotion, period } = toPromotion(parsed.data);
      if (discountState(period, today) !== "active") continue;
      const productId = parsed.data.productId as ProductId;
      found.set(productId, [...(found.get(productId) ?? []), promotion]);
    }
    return ok(found);
  });
}

/** The free deliveries active today with their zones, in one query. */
export function readActiveFreeDeliveries(now = new Date()): Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>> {
  const operation = "active_free_deliveries";
  return read(operation, async () => {
    const today = salesCalendarDay(now);
    const rows = await prisma.$queryRaw<unknown[]>`
      SELECT f."id", f."name", f."minimum"::text AS "minimum", f."currency", f."allZones",
        ARRAY(SELECT z."zoneId"::text FROM "FreeDeliveryZone" z WHERE z."companyId" = f."companyId" AND z."freeDeliveryId" = f."id" ORDER BY z."zoneId") AS "zoneIds",
        to_char(f."startsOn", 'YYYY-MM-DD') AS "startsOn", to_char(f."endsOn", 'YYYY-MM-DD') AS "endsOn", f."switchedOff"
      FROM "FreeDelivery" f
      WHERE NOT f."switchedOff" AND (f."endsOn" IS NULL OR f."endsOn" >= ${today}::date)
      ORDER BY f."createdAt", f."id"`;
    const found: FreeDeliveryTerms[] = [];
    for (const row of rows) {
      const parsed = freeDeliveryRowSchema.safeParse(row);
      if (!parsed.success) return invalidStored(operation);
      const { terms, period } = toFreeDelivery(parsed.data);
      if (discountState(period, today) === "active") found.push(terms);
    }
    return ok<readonly FreeDeliveryTerms[]>(found);
  });
}

/** The sellers' cap percentage, or null when none is defined. */
export function readSellerDiscountCap(): Promise<Result<number | null, ActiveDiscountsError>> {
  const operation = "seller_discount_cap";
  return read(operation, async () => {
    const row = await prisma.sellerDiscountCap.findFirst({ select: { percent: true } });
    if (row === null) return ok(null);
    const parsed = sellerCapRowSchema.safeParse(row);
    return parsed.success ? ok(parsed.data.percent) : invalidStored(operation);
  });
}
