import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { discountCapabilities } from "@core/src/features/discounts/reads-composition";
import { readActiveFreeDeliveries, readActivePromotions } from "@core/src/features/discounts/infrastructure/active-discounts";
import type { ProductId } from "@core/src/features/products/domain/product";
import { createSalesStore } from "@core/tests/support/sales-summary-seed";

type Store = Awaited<ReturnType<typeof createSalesStore>>;
/** 27/12 23:59 and 28/12 00:00 in Lima. */
const lastMinute = new Date("2026-12-28T04:59:00.000Z");
const nextDay = new Date("2026-12-28T05:00:00.000Z");
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

let mine: Store;
let theirs: Store;
const seeded = new Map<Store, Readonly<{ productIds: ProductId[]; zoneId: string; promotionId: string; freeDeliveryId: string }>>();

async function seedDiscounts(store: Store) {
  await withTenantIsolation(store.companyId, async () => {
    const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: store.variantId } });
    const second = randomUUID();
    await prisma.product.create({ data: { id: second, name: "Gorra", currency: "PEN", qrCode: randomUUID(), status: "active", createdAt: new Date(), updatedAt: new Date() } });
    const zoneId = randomUUID();
    await prisma.deliveryZone.create({ data: { id: zoneId, name: "Lima", enabled: true } });
    const promotion = async (name: string, value: { percent?: number; amount?: number }, products: string[], extra: Partial<{ switchedOff: boolean; endsOn: string }> = {}) => {
      const id = randomUUID();
      await prisma.productPromotion.create({ data: { id, name, percent: value.percent ?? null, amount: value.amount ?? null, currency: "PEN",
        startsOn: day("2026-12-20"), endsOn: day(extra.endsOn ?? "2026-12-27"), switchedOff: extra.switchedOff ?? false, createdAt: new Date() } });
      for (const productId of products) await prisma.productPromotionProduct.create({ data: { promotionId: id, productId } });
      return id;
    };
    const promotionId = await promotion("Polos 20", { percent: 20 }, [variant.productId, second]);
    await promotion("Gorra 5", { amount: 5 }, [second]);
    await promotion("Apagada", { percent: 50 }, [second], { switchedOff: true });
    await promotion("Terminada", { percent: 60 }, [second], { endsOn: "2026-12-21" });
    const freeDeliveryId = randomUUID();
    await prisma.freeDelivery.create({ data: { id: freeDeliveryId, name: "Desde 100", minimum: 100, currency: "PEN", allZones: false, startsOn: day("2026-12-20"), endsOn: null, createdAt: new Date() } });
    await prisma.freeDeliveryZone.create({ data: { freeDeliveryId, zoneId } });
    await prisma.sellerDiscountCap.create({ data: { percent: 10 } });
    seeded.set(store, { productIds: [variant.productId as ProductId, second as ProductId], zoneId, promotionId, freeDeliveryId });
  });
}

beforeAll(async () => {
  mine = await createSalesStore("Descuentos A");
  theirs = await createSalesStore("Descuentos B");
  await seedDiscounts(mine);
  await seedDiscounts(theirs);
});

afterAll(async () => {
  for (const store of [mine, theirs]) {
    await store.dispose();
    await withTenantIsolation(store.companyId, async () => {
      await prisma.productPromotion.deleteMany(); await prisma.freeDelivery.deleteMany(); await prisma.sellerDiscountCap.deleteMany(); await prisma.deliveryZone.deleteMany();
    });
  }
});

test("reads the promotions of several products with one query, only the active ones of the day in Lima", async () => {
  const { productIds, promotionId } = seeded.get(mine)!;
  await withTenantIsolation(mine.companyId, async () => {
    const queries = vi.spyOn(prisma, "$queryRaw");
    const found = await readActivePromotions(productIds, lastMinute);
    expect(queries).toHaveBeenCalledTimes(1);
    queries.mockRestore();
    if (!found.success) throw new Error(found.error.message);
    expect(found.data.get(productIds[0])).toEqual([{ id: promotionId, name: "Polos 20", value: { kind: "percent", percent: 20 } }]);
    expect(found.data.get(productIds[1])!.map((promotion) => promotion.name).sort()).toEqual(["Gorra 5", "Polos 20"]);
    expect(await readActivePromotions(productIds, nextDay)).toEqual({ success: true, data: new Map() });
    expect(await readActivePromotions([])).toEqual({ success: true, data: new Map() });
  });
});

test("a company cannot read or change another's promotions, free deliveries or cap", async () => {
  const own = seeded.get(mine)!;
  const other = seeded.get(theirs)!;
  await withTenantIsolation(mine.companyId, async () => {
    expect(await readActivePromotions(other.productIds, lastMinute)).toEqual({ success: true, data: new Map() });
    expect(await readActiveFreeDeliveries(lastMinute)).toEqual({ success: true, data: [
      { id: own.freeDeliveryId, name: "Desde 100", minimum: { amount: 100, currency: "PEN" }, zones: { kind: "some", zoneIds: [own.zoneId] } },
    ] });
    expect(await discountCapabilities.sellerDiscountCap()).toEqual({ success: true, data: 10 });
    expect((await prisma.productPromotion.updateMany({ where: { id: other.promotionId }, data: { switchedOff: true } })).count).toBe(0);
    expect((await prisma.freeDelivery.deleteMany({ where: { id: other.freeDeliveryId } })).count).toBe(0);
    expect(await prisma.sellerDiscountCap.count()).toBe(1);
    await expect(prisma.productPromotionProduct.create({ data: { promotionId: other.promotionId, productId: own.productIds[0] } })).rejects.toThrow();
    await expect(prisma.freeDeliveryZone.create({ data: { freeDeliveryId: own.freeDeliveryId, zoneId: other.zoneId } })).rejects.toThrow();
  });
});

test("a zone of a free delivery cannot be deleted", async () => {
  await withTenantIsolation(mine.companyId, async () => {
    await expect(prisma.deliveryZone.delete({ where: { id: seeded.get(mine)!.zoneId } })).rejects.toThrow();
  });
});

test("the database refuses a line above its regular price, a total that does not match and a given delivery with a charge", async () => {
  const orderId = await mine.sell({ number: 2001, createdAt: new Date("2026-12-22T15:00:00.000Z"), items: 80, charge: 10 });
  await withTenantIsolation(mine.companyId, async () => {
    const item = (data: Prisma.OrderItemUpdateManyMutationInput) => prisma.orderItem.updateMany({ where: { orderId }, data });
    const order = (data: Prisma.OrderUpdateManyMutationInput) => prisma.order.updateMany({ where: { id: orderId }, data });
    const discount = { value: { kind: "percent", percent: 10 }, reason: null, givenBy: { userId: "u", name: "Ana" } };
    await expect(item({ regularUnitPrice: 79 })).rejects.toThrow();
    await expect(item({ orderDiscountShare: 81 })).rejects.toThrow();
    await expect(order({ total: 89 })).rejects.toThrow();
    await expect(order({ discountAmount: 8, total: 82 })).rejects.toThrow();
    await expect(order({ discount, discountAmount: 80, total: 10 })).rejects.toThrow();
    await expect(order({ freeDelivery: { id: "f" } })).rejects.toThrow();
    await item({ regularUnitPrice: 100, orderDiscountShare: 8 });
    await order({ discount, discountAmount: 8, total: 82 });
    await order({ freeDelivery: { id: "f" }, deliveryCharge: 0, total: 72 });
    await item({ unitPrice: 0, subtotal: 0, orderDiscountShare: 0 });
  });
});
