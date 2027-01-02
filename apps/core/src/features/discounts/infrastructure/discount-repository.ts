import { Prisma } from "@prisma/client";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import type { DiscountError, DiscountKind, ListedDiscount } from "@core/src/features/discounts/domain/discount";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import { freeDeliveryRowSchema, promotionRowSchema, sellerCapRowSchema, toFreeDelivery, toPromotion } from "@core/src/features/discounts/infrastructure/discount-rows";
import { discountQuery, invalidStored, lockKey } from "@core/src/features/discounts/infrastructure/discount-storage";

const day = (date: Date) => date.toISOString().slice(0, 10);
const dateOf = (value: string) => new Date(`${value}T00:00:00.000Z`);

type Read<T> = Promise<Result<T, DiscountError>>;

export async function readSummaries(): Read<readonly ListedDiscount[]> {
  const select = { id: true, name: true, startsOn: true, endsOn: true, switchedOff: true, createdAt: true } as const;
  return discountQuery("list_discounts", async () => {
    const [promotions, freeDeliveries] = [await prisma.productPromotion.findMany({ select }), await prisma.freeDelivery.findMany({ select })];
    const summary = (kind: DiscountKind) => (row: (typeof freeDeliveries)[number]): ListedDiscount =>
      ({ kind, id: row.id, name: row.name, startsOn: day(row.startsOn), endsOn: row.endsOn ? day(row.endsOn) : null, switchedOff: row.switchedOff, createdAt: row.createdAt });
    return [...promotions.map(summary("promotion")), ...freeDeliveries.map(summary("free_delivery"))];
  });
}

export async function readPromotions(ids: readonly string[]): Read<readonly StoredPromotion[]> {
  const operation = "find_promotions";
  const read = await discountQuery(operation, async () => ids.length === 0 ? [] : prisma.productPromotion.findMany({
    where: { id: { in: [...ids] } }, include: { products: { select: { productId: true } } },
  }));
  if (!read.success) return read;
  const found: StoredPromotion[] = [];
  for (const row of read.data) {
    // The same strict row the capabilities read; its product id is not part of this read, so one of its own stands in.
    const parsed = promotionRowSchema.safeParse({ productId: row.id, id: row.id, name: row.name, percent: row.percent, amount: row.amount?.toFixed(2) ?? null,
      currency: row.currency, startsOn: day(row.startsOn), endsOn: day(row.endsOn), switchedOff: row.switchedOff });
    if (!parsed.success) return invalidStored(operation);
    const { promotion } = toPromotion(parsed.data);
    found.push({ id: row.id, name: promotion.name, value: promotion.value, productIds: row.products.map((product) => product.productId),
      startsOn: parsed.data.startsOn, endsOn: parsed.data.endsOn, switchedOff: row.switchedOff, version: row.version, createdAt: row.createdAt });
  }
  return ok(found);
}

export async function readFreeDeliveries(ids: readonly string[]): Read<readonly StoredFreeDelivery[]> {
  const operation = "find_free_deliveries";
  const read = await discountQuery(operation, async () => ids.length === 0 ? [] : prisma.freeDelivery.findMany({
    where: { id: { in: [...ids] } }, include: { zones: { select: { zoneId: true }, orderBy: { zoneId: "asc" } } },
  }));
  if (!read.success) return read;
  const found: StoredFreeDelivery[] = [];
  for (const row of read.data) {
    const parsed = freeDeliveryRowSchema.safeParse({ id: row.id, name: row.name, minimum: row.minimum.toFixed(2), currency: row.currency, allZones: row.allZones,
      zoneIds: row.zones.map((zone) => zone.zoneId), startsOn: day(row.startsOn), endsOn: row.endsOn ? day(row.endsOn) : null, switchedOff: row.switchedOff });
    if (!parsed.success) return invalidStored(operation);
    const { terms, period } = toFreeDelivery(parsed.data);
    found.push({ id: row.id, name: terms.name, minimum: terms.minimum.amount, currency: terms.minimum.currency, zones: terms.zones, ...period,
      version: row.version, createdAt: row.createdAt });
  }
  return ok(found);
}

export async function countUnreachedProducts(promotionIds: readonly string[]): Read<ReadonlyMap<string, number>> {
  if (promotionIds.length === 0) return ok(new Map());
  return discountQuery("count_unreached_products", async () => {
    const rows = await prisma.$queryRaw<{ id: string; products: number }[]>(Prisma.sql`
      SELECT p."id", count(DISTINCT link."productId")::int AS "products"
      FROM "ProductPromotion" p
      JOIN "ProductPromotionProduct" link ON link."companyId" = p."companyId" AND link."promotionId" = p."id"
      JOIN "ProductVariant" v ON v."companyId" = link."companyId" AND v."productId" = link."productId" AND v."status" = 'active'
      WHERE p."id" IN (${Prisma.join(promotionIds.map((id) => Prisma.sql`${id}::uuid`))}) AND p."amount" IS NOT NULL
        AND (v."salePrice" <= p."amount" OR EXISTS (SELECT 1 FROM "ProductVariantVolumePrice" tier
          WHERE tier."companyId" = v."companyId" AND tier."variantId" = v."id" AND tier."unitPrice" <= p."amount"))
      GROUP BY p."id"`);
    return new Map(rows.map((row) => [row.id, row.products]));
  });
}

export async function lockPromotion(id: string): Read<StoredPromotion | null> {
  const locked = await discountQuery("lock_promotion", () => lockKey(id));
  if (!locked.success) return locked;
  const read = await readPromotions([id]);
  return read.success ? ok(read.data[0] ?? null) : read;
}

export async function lockFreeDelivery(id: string): Read<StoredFreeDelivery | null> {
  const locked = await discountQuery("lock_free_delivery", () => lockKey(id));
  if (!locked.success) return locked;
  const read = await readFreeDeliveries([id]);
  return read.success ? ok(read.data[0] ?? null) : read;
}

export function writePromotion(promotion: StoredPromotion, currency: string): Read<void> {
  const { id, value } = promotion;
  const data = {
    name: promotion.name, percent: value.kind === "percent" ? value.percent : null, amount: value.kind === "amount" ? value.amount.amount : null,
    currency: value.kind === "amount" ? value.amount.currency : currency, startsOn: dateOf(promotion.startsOn), endsOn: dateOf(promotion.endsOn), version: promotion.version,
  };
  return discountQuery("write_promotion", async () => {
    await prisma.productPromotion.upsert({ where: { id }, create: { id, ...data, createdAt: promotion.createdAt }, update: data });
    await prisma.productPromotionProduct.deleteMany({ where: { promotionId: id } });
    await prisma.productPromotionProduct.createMany({ data: promotion.productIds.map((productId) => ({ promotionId: id, productId })) });
  });
}

export function writeFreeDelivery(freeDelivery: StoredFreeDelivery): Read<void> {
  const { id, zones } = freeDelivery;
  const data = {
    name: freeDelivery.name, minimum: freeDelivery.minimum, currency: freeDelivery.currency, allZones: zones.kind === "all",
    startsOn: dateOf(freeDelivery.startsOn), endsOn: freeDelivery.endsOn ? dateOf(freeDelivery.endsOn) : null, version: freeDelivery.version,
  };
  return discountQuery("write_free_delivery", async () => {
    await prisma.freeDelivery.upsert({ where: { id }, create: { id, ...data, createdAt: freeDelivery.createdAt }, update: data });
    await prisma.freeDeliveryZone.deleteMany({ where: { freeDeliveryId: id } });
    if (zones.kind === "some") await prisma.freeDeliveryZone.createMany({ data: zones.zoneIds.map((zoneId) => ({ freeDeliveryId: id, zoneId })) });
  });
}

export async function lockPeriod(kind: DiscountKind, id: string) {
  const read = kind === "promotion" ? await lockPromotion(id) : await lockFreeDelivery(id);
  return read.success ? ok(read.data ? { startsOn: read.data.startsOn, endsOn: read.data.endsOn, switchedOff: read.data.switchedOff } : null) : read;
}

export function writeSwitch(kind: DiscountKind, id: string, switchedOff: boolean): Read<void> {
  return discountQuery("switch_discount", async () => {
    if (kind === "promotion") await prisma.productPromotion.updateMany({ where: { id }, data: { switchedOff } });
    else await prisma.freeDelivery.updateMany({ where: { id }, data: { switchedOff } });
  });
}

export async function findSellerCap(): Read<SellerCap> {
  const operation = "find_seller_cap";
  const read = await discountQuery(operation, () => prisma.sellerDiscountCap.findFirst({ select: { percent: true, version: true } }));
  if (!read.success) return read;
  if (!read.data) return ok({ percent: null, version: 0 });
  const parsed = sellerCapRowSchema.safeParse({ percent: read.data.percent });
  return parsed.success ? ok({ percent: parsed.data.percent, version: read.data.version }) : invalidStored(operation);
}

export async function lockSellerCap(): Read<SellerCap> {
  const locked = await discountQuery("lock_seller_cap", () => lockKey("seller-cap"));
  return locked.success ? findSellerCap() : locked;
}

export function writeSellerCap(cap: SellerCap, companyId: string): Read<void> {
  return discountQuery("write_seller_cap", async () => {
    await prisma.sellerDiscountCap.upsert({ where: { companyId }, create: cap, update: cap });
  });
}
