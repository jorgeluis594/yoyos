import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { nextCalendarDay, salesCalendarDay } from "@shared/orders-date";
import { getCompanyId, prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { listDiscountsWithOrders } from "@core/src/composition/discount-list";
import { discounts, type DiscountAccess } from "@core/src/features/discounts/composition";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { discountCapabilities } from "@core/src/features/discounts/reads-composition";
import type { ProductId } from "@core/src/features/products/domain/product";
import { createSalesStore } from "@core/tests/support/sales-summary-seed";

type Store = Awaited<ReturnType<typeof createSalesStore>>;

let mine: Store;
let theirs: Store;
const today = salesCalendarDay(new Date());
const tomorrow = nextCalendarDay(today);

const inStore = <T>(store: Store, work: () => Promise<T>) => withTenantIsolation(store.companyId, work);
const accessOf = (store: Store) => ({ companyId: store.companyId, userId: store.sellerId, currency: "PEN" }) as DiscountAccess;
const productOf = async (store: Store) => (await prisma.productVariant.findUniqueOrThrow({ where: { id: store.variantId } })).productId as ProductId;
const promotion = (productId: string, id: string = randomUUID()) => ({
  id, version: null as number | null, name: "Semana del polo", value: { kind: "percent" as const, percent: 20 }, productIds: [productId], startsOn: today, endsOn: tomorrow,
});
const freeDelivery = (id: string = randomUUID()) => ({
  id, version: null as number | null, name: "Entrega gratis Lima", minimum: 100, zones: { kind: "all" as const }, startsOn: today, endsOn: null as string | null,
});
const listed = async () => {
  const list = await listDiscountsWithOrders({ search: null, state: null, page: 1 }, { companyId: getCompanyId() as CompanyId });
  if (!list.success) throw new Error(list.error.message);
  return list.data.rows;
};
const clearDiscounts = async () => {
  await prisma.productPromotion.deleteMany(); await prisma.freeDelivery.deleteMany(); await prisma.sellerDiscountCap.deleteMany(); await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryZone.deleteMany(); await prisma.companyDeliverySettings.deleteMany();
};

beforeAll(async () => {
  mine = await createSalesStore("Descuentos propios");
  theirs = await createSalesStore("Descuentos ajenos");
});

afterAll(async () => {
  for (const store of [mine, theirs]) {
    await inStore(store, clearDiscounts);
    await store.dispose();
  }
});

test("a created promotion is active, answered to other features and can be switched off and on", async () => {
  await inStore(mine, async () => {
    const productId = await productOf(mine);
    const input = promotion(productId);
    expect(await discounts.savePromotion(input, accessOf(mine))).toMatchObject({ success: true, data: { created: true, promotion: { version: 1 } } });
    expect(await listed()).toMatchObject([{ kind: "promotion", state: "active", unreachedProducts: 0 }]);
    const active = await discountCapabilities.activePromotions([productId]);
    expect(active.success && active.data.get(productId)).toEqual([{ id: input.id, name: "Semana del polo", value: { kind: "percent", percent: 20 } }]);

    expect(await discounts.switch({ kind: "promotion", id: input.id, on: false }, accessOf(mine))).toEqual({ success: true, data: { state: "off" } });
    expect(await discountCapabilities.activePromotions([productId])).toEqual({ success: true, data: new Map() });
    expect(await discounts.switch({ kind: "promotion", id: input.id, on: true }, accessOf(mine))).toEqual({ success: true, data: { state: "active" } });
    await clearDiscounts();
  });
});

test("saving the same new promotion twice stores one", async () => {
  await inStore(mine, async () => {
    const input = promotion(await productOf(mine));
    const results = await Promise.all([discounts.savePromotion(input, accessOf(mine)), discounts.savePromotion(input, accessOf(mine))]);
    expect(results.map((result) => result.success && result.data.created).sort()).toEqual([false, true]);
    expect(await prisma.productPromotion.count()).toBe(1);
    expect(await discounts.savePromotion({ ...input, name: "Otra" }, accessOf(mine))).toMatchObject({ success: false, error: { code: "DISCOUNT_CHANGED" } });
    await clearDiscounts();
  });
});

test("the second of two edits of a promotion is refused", async () => {
  await inStore(mine, async () => {
    const input = promotion(await productOf(mine));
    await discounts.savePromotion(input, accessOf(mine));
    const first = await discounts.savePromotion({ ...input, version: 1, name: "Primera" }, accessOf(mine));
    const second = await discounts.savePromotion({ ...input, version: 1, name: "Segunda" }, accessOf(mine));
    expect(first).toMatchObject({ success: true, data: { promotion: { version: 2 } } });
    expect(second).toMatchObject({ success: false, error: { code: "DISCOUNT_CHANGED" } });
    expect(await prisma.productPromotion.findFirstOrThrow()).toMatchObject({ name: "Primera", version: 2 });
    await clearDiscounts();
  });
});

test("an amount that a later price, variant or price by quantity reaches is counted once per product", async () => {
  await inStore(mine, async () => {
    const productId = await productOf(mine);
    const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: mine.variantId } });
    await prisma.productVariant.update({ where: { id: variant.id }, data: { salePrice: 50 } });
    const input = { ...promotion(productId), value: { kind: "amount" as const, amount: { amount: 10, currency: "PEN" as const } } };
    expect(await discounts.savePromotion(input, accessOf(mine))).toMatchObject({ success: true });
    expect(await listed()).toMatchObject([{ unreachedProducts: 0 }]);

    await prisma.productVariantVolumePrice.create({ data: { productId, variantId: variant.id, minQuantity: 10, unitPrice: 7 } });
    expect(await listed()).toMatchObject([{ unreachedProducts: 1 }]);
    await prisma.productVariant.update({ where: { id: variant.id }, data: { salePrice: 8 } });
    expect(await listed()).toMatchObject([{ unreachedProducts: 1 }]);
    expect(await discounts.savePromotion({ ...input, version: 1 }, accessOf(mine)))
      .toMatchObject({ success: false, error: { code: "AMOUNT_REACHES_PRICE", price: { amount: 7, currency: "PEN" } } });

    // Only a new variant under the amount: the product is counted again.
    await prisma.productVariantVolumePrice.deleteMany();
    await prisma.productVariant.update({ where: { id: variant.id }, data: { salePrice: 50 } });
    expect(await listed()).toMatchObject([{ unreachedProducts: 0 }]);
    const added = randomUUID();
    await prisma.productVariant.create({ data: { ...variant, id: added, sku: `SKU-${added}`, qrCode: added, combinationKey: added, salePrice: 9 } });
    expect(await listed()).toMatchObject([{ unreachedProducts: 1 }]);
    await prisma.productVariant.delete({ where: { id: added } });
    await prisma.productVariant.update({ where: { id: variant.id }, data: { salePrice: variant.salePrice } });
    await clearDiscounts();
  });
});

test("an ended promotion cannot be edited or switched", async () => {
  await inStore(mine, async () => {
    const input = { ...promotion(await productOf(mine)), startsOn: "2026-01-01", endsOn: "2026-01-02" };
    await discounts.savePromotion(input, accessOf(mine));
    expect(await discounts.savePromotion({ ...input, version: 1 }, accessOf(mine))).toMatchObject({ success: false, error: { code: "DISCOUNT_ENDED" } });
    expect(await discounts.switch({ kind: "promotion", id: input.id, on: false }, accessOf(mine))).toMatchObject({ success: false, error: { code: "DISCOUNT_ENDED" } });
    await clearDiscounts();
  });
});

test("a free delivery without an end date is active, and one for some zones needs existing zones", async () => {
  await inStore(mine, async () => {
    const zoneId = randomUUID();
    // A store has zones only once its delivery settings exist.
    await prisma.companyDeliverySettings.create({ data: { version: 1, storeEnabled: false } });
    await prisma.deliveryZone.create({ data: { id: zoneId, name: "Lima", enabled: true, districts: { create: [{ districtCode: "150101" }] } } });
    const input = freeDelivery();
    expect(await discounts.saveFreeDelivery({ ...input, zones: { kind: "some", zoneIds: [] } }, accessOf(mine)))
      .toMatchObject({ success: false, error: { code: "INVALID_DISCOUNT", field: "zones" } });
    const unknown = randomUUID();
    expect(await discounts.saveFreeDelivery({ ...input, zones: { kind: "some", zoneIds: [unknown] } }, accessOf(mine)))
      .toMatchObject({ success: false, error: { code: "ZONES_UNAVAILABLE", zoneIds: [unknown] } });
    expect(await discounts.saveFreeDelivery({ ...input, zones: { kind: "some", zoneIds: [zoneId] } }, accessOf(mine))).toMatchObject({ success: true });
    expect(await listed()).toMatchObject([{ kind: "free_delivery", state: "active", freeDelivery: { endsOn: null, zones: { kind: "some", zoneIds: [zoneId] } } }]);
    await clearDiscounts();
  });
});

test("the cap is saved by version and can be emptied", async () => {
  await inStore(mine, async () => {
    expect(await discounts.readSellerCap()).toEqual({ success: true, data: { percent: null, version: 0 } });
    expect(await discounts.saveSellerCap({ percent: 10, version: 0 }, accessOf(mine))).toEqual({ success: true, data: { percent: 10, version: 1 } });
    expect(await discounts.saveSellerCap({ percent: 20, version: 0 }, accessOf(mine))).toMatchObject({ success: false, error: { code: "DISCOUNT_CHANGED" } });
    expect(await discounts.saveSellerCap({ percent: 101, version: 1 }, accessOf(mine))).toMatchObject({ success: false, error: { code: "INVALID_DISCOUNT" } });
    expect(await discounts.saveSellerCap({ percent: null, version: 1 }, accessOf(mine))).toEqual({ success: true, data: { percent: null, version: 2 } });
    await clearDiscounts();
  });
});

test("a company cannot write another's promotions, free deliveries, products or cap", async () => {
  const own = promotion(await inStore(mine, () => productOf(mine)));
  const ownDelivery = freeDelivery();
  await inStore(mine, async () => {
    await discounts.savePromotion(own, accessOf(mine));
    await discounts.saveFreeDelivery(ownDelivery, accessOf(mine));
    await discounts.saveSellerCap({ percent: 10, version: 0 }, accessOf(mine));
  });

  await inStore(theirs, async () => {
    const access = accessOf(theirs);
    expect(await discounts.find("promotion", own.id)).toMatchObject({ success: false, error: { code: "DISCOUNT_NOT_FOUND" } });
    expect(await discounts.savePromotion({ ...own, version: 1 }, access)).toMatchObject({ success: false, error: { code: "DISCOUNT_NOT_FOUND" } });
    for (const [kind, id] of [["promotion", own.id], ["free_delivery", ownDelivery.id]] as const)
      expect(await discounts.switch({ kind, id, on: false }, access)).toMatchObject({ success: false, error: { code: "DISCOUNT_NOT_FOUND" } });
    expect(await discounts.savePromotion(promotion(own.productIds[0]!), access)).toMatchObject({ success: false, error: { code: "PRODUCTS_UNAVAILABLE" } });
    expect(await discounts.searchProducts("")).toMatchObject({ success: true, data: [{ id: await productOf(theirs) }] });
    expect(await discounts.saveSellerCap({ percent: 50, version: 0 }, access)).toEqual({ success: true, data: { percent: 50, version: 1 } });
    expect(await listed()).toEqual([]);
  });

  await inStore(mine, async () => {
    expect(await discounts.readSellerCap()).toEqual({ success: true, data: { percent: 10, version: 1 } });
    expect((await listed()).map((row) => row.state)).toEqual(["active", "active"]);
  });
});

test("duplicating leaves the original as it was and creates one that is on", async () => {
  await inStore(mine, async () => {
    const input = promotion(await productOf(mine));
    await discounts.savePromotion(input, accessOf(mine));
    await discounts.switch({ kind: "promotion", id: input.id, on: false }, accessOf(mine));
    const stored = await prisma.productPromotion.count();
    const original = await discounts.find("promotion", input.id);
    if (!original.success || original.data.kind !== "promotion") throw new Error("missing original");

    const copy = { ...input, id: randomUUID(), productIds: [...original.data.promotion.productIds] };
    expect(await discounts.savePromotion(copy, accessOf(mine))).toMatchObject({ success: true, data: { created: true, promotion: { switchedOff: false, version: 1 } } });
    const after = await discounts.find("promotion", input.id);
    expect(after.success && after.data.kind === "promotion" && after.data.promotion).toEqual(original.data.promotion);
    expect(await prisma.productPromotion.count()).toBe(stored + 1);
    await clearDiscounts();
  });
});

test("a duplicate of another business's discount does not open", async () => {
  const input = freeDelivery();
  await inStore(theirs, () => discounts.saveFreeDelivery(input, accessOf(theirs)));
  await inStore(mine, async () => {
    expect(await discounts.find("free_delivery", input.id)).toMatchObject({ success: false, error: { code: "DISCOUNT_NOT_FOUND" } });
  });
  await inStore(theirs, clearDiscounts);
});
