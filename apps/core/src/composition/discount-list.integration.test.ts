import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { FreeDeliveryTerms } from "@shared/discounts";
import { listDiscountsWithOrders } from "@core/src/composition/discount-list";
import type { DiscountListCriteria } from "@core/src/features/discounts/application/list-discounts";
import { discounts } from "@core/src/features/discounts/composition";
import { findOrderAggregate, saveDelivery } from "@core/src/features/orders/infrastructure/order-repository";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import { orderStateMachine, settleFreeDelivery, type DeliverySnapshot, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { orderRoutes } from "@core/src/features/orders/presentation/api-routes";
import { orderItemsRoutes } from "@core/src/features/orders/presentation/order-items-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const reads = { "x-order-discounts": "1" };

type Store = Readonly<{ companyId: string; sellerId: string; variants: readonly string[]; productIds: readonly string[] }>;
const newStore = (): Store => ({ companyId: randomUUID(), sellerId: randomUUID(), variants: [randomUUID(), randomUUID(), randomUUID()], productIds: [randomUUID(), randomUUID(), randomUUID()] });
const mine = newStore(), theirs = newStore();
const servers = new Map<string, { server: Server; base: string }>();
const inStore = <T>(store: Store, work: () => PromiseLike<T>) => withTenantIsolation(store.companyId, async () => await work());

beforeAll(async () => {
  for (const store of [mine, theirs]) {
    await inStore(store, async () => {
      await createTestCompany({ data: { id: store.companyId, name: "Discount list", country: "PE" } });
      await systemPrisma.user.create({ data: { id: store.sellerId, name: "Seller", email: `${store.sellerId}@example.test`, companyId: store.companyId, companyRole: "admin" } });
      for (const [index, variantId] of store.variants.entries()) await seedProduct({ id: store.productIds[index], name: `Polo ${index}`, qrCode: store.productIds[index],
        variants: [{ id: variantId, sku: `SKU-${variantId}`, salePrice: 50, qrCode: variantId, stock: 100n }] });
    });
    const app = express();
    app.use(express.json());
    app.use((_request, response, next) => {
      response.locals.auth = { permissions: permissionsOf("admin"), features: [], company: { id: store.companyId, country: "PE" }, user: { id: store.sellerId, name: "Seller" } };
      void withTenantIsolation(store.companyId, async () => next());
    });
    app.use("/api/orders", orderItemsRoutes);
    app.use("/api/orders", orderRoutes);
    const server = await new Promise<Server>((resolve) => { const started = app.listen(0, "127.0.0.1", () => resolve(started)); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a port");
    servers.set(store.companyId, { server, base: `http://127.0.0.1:${address.port}/api/orders` });
  }
});

const clear = (store: Store) => inStore(store, async () => {
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.productPromotion.deleteMany();
  await prisma.freeDelivery.deleteMany();
});
beforeEach(async () => { await clear(mine); await clear(theirs); });

afterAll(async () => {
  for (const store of [mine, theirs]) {
    await new Promise((resolve) => servers.get(store.companyId)!.server.close(resolve));
    await clear(store);
    await inStore(store, async () => {
      await deleteSeededProducts();
      await systemPrisma.user.delete({ where: { id: store.sellerId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: store.companyId } });
    });
  }
});

async function promotion(store: Store, name = "Live de Año Nuevo", products: readonly string[] = store.productIds): Promise<string> {
  const id = randomUUID();
  await inStore(store, async () => {
    await prisma.productPromotion.create({ data: { id, name, percent: 20, currency: "PEN", startsOn: new Date("2020-01-01"), endsOn: new Date("2099-12-31"), createdAt: new Date() } });
    for (const productId of products) await prisma.productPromotionProduct.create({ data: { promotionId: id, productId } });
  });
  return id;
}

async function send(store: Store, path: string, method: "POST" | "PATCH", body: object) {
  const response = await fetch(`${servers.get(store.companyId)!.base}${path}`, { method, headers: { ...reads, "content-type": "application/json" }, body: JSON.stringify(body) });
  expect(response.status).toBeLessThan(300);
  return response.json();
}
/** One line of each variant given, with a manual discount of that percentage where there is one. */
async function order(store: Store, variantIds: readonly string[], manual: Readonly<Record<string, number>> = {}, quantity = 1): Promise<OrderId> {
  const created = await send(store, "/", "POST", { id: randomUUID(), items: variantIds.map((variantId) => ({ variantId, quantity,
    ...manual[variantId] ? { discount: { value: { kind: "percent", percent: manual[variantId] }, reason: null } } : {} })) });
  return created.id as OrderId;
}

async function listOf(store: Store, criteria: Partial<DiscountListCriteria> = {}) {
  const result = await inStore(store, () => listDiscountsWithOrders({ search: null, state: null, page: 1, ...criteria }, { companyId: store.companyId as CompanyId }));
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
const ordersOf = async (store: Store, id: string) => (await listOf(store)).rows.find((row) => (row.kind === "promotion" ? row.promotion.id : row.freeDelivery.id) === id)!.orders;

test("counts an order once for three products in the same promotion, and not after it is cancelled", async () => {
  const id = await promotion(mine);
  const sale = await order(mine, mine.variants);
  expect(await ordersOf(mine, id)).toBe(1);
  await send(mine, `/${sale}/cancel`, "POST", {});
  expect(await ordersOf(mine, id)).toBe(0);
});

test("does not count a promotion that lost to a manual discount, and counts it when it won on another product", async () => {
  const id = await promotion(mine);
  const [polo, jean] = mine.variants;
  await order(mine, [polo], { [polo]: 50 });
  expect(await ordersOf(mine, id)).toBe(0);
  await order(mine, [polo, jean], { [polo]: 50 });
  expect(await ordersOf(mine, id)).toBe(1);
});

test("does not count a promotion kept on a line it takes nothing off", async () => {
  const id = await promotion(mine);
  const sale = await order(mine, [mine.variants[0]]);
  await inStore(mine, () => prisma.orderItem.updateMany({ where: { orderId: sale }, data: { unitPrice: 50, subtotal: 50 } }));
  expect(await ordersOf(mine, id)).toBe(0);
});

test("counts a free delivery until an edit loses it", async () => {
  const id = randomUUID();
  const terms: FreeDeliveryTerms = { id, name: "Desde 60", minimum: pen(60), zones: { kind: "all" } };
  await inStore(mine, () => prisma.freeDelivery.create({ data: { id, name: terms.name, minimum: 60, currency: "PEN", allZones: true, startsOn: new Date("2020-01-01"), createdAt: new Date() } }));
  const sale = await order(mine, [mine.variants[0]], {}, 2);
  const read = () => inStore(mine, async () => {
    const found = await findOrderAggregate(sale, mine.companyId as CompanyId);
    if (!found.success || !found.data) throw new Error("Expected the order");
    return found.data;
  });
  const save = (next: OrderAggregate) => inStore(mine, () => withinTransaction(async () => { await saveDelivery(sale, mine.companyId as CompanyId, next); return ok(null); }));
  const home = { method: "home", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } },
    destination: { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", address: "Jr. 1", instructions: null },
    pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null },
    recordedBy: { kind: "seller", userId: mine.sellerId } } as unknown as DeliverySnapshot;
  const delivered = orderStateMachine.setDelivery(await read(), { resolved: { delivery: home, cost: pen(10), zoneId: randomUUID(), dispatch: null } });
  if (!delivered.success) throw new Error("Expected the delivery");
  await save(delivered.data);
  const given = settleFreeDelivery(await read(), [terms]);
  if (!given.success) throw new Error("Expected the free delivery");
  await save(given.data);
  expect(await ordersOf(mine, id)).toBe(1);

  await send(mine, `/${sale}/items`, "PATCH", { version: 1, base: orderRevisions(await read()).items, lines: [{ variantId: mine.variants[0], quantity: 1 }], freeDeliveryLoss: "accept" });
  expect(await ordersOf(mine, id)).toBe(0);
});

test("does not count a catalog order the buyer has not confirmed", async () => {
  const id = await promotion(mine);
  const sale = await order(mine, [mine.variants[0]]);
  await inStore(mine, () => prisma.order.updateMany({ where: { id: sale }, data: { fromCatalog: true, checkoutEnabledAt: new Date(), sellerId: null } }));
  expect(await ordersOf(mine, id)).toBe(0);
  await inStore(mine, () => prisma.order.updateMany({ where: { id: sale }, data: { checkoutConfirmedAt: new Date() } }));
  expect(await ordersOf(mine, id)).toBe(1);
});

test("never lists, finds or counts the discounts and orders of another business", async () => {
  const own = await promotion(mine, "Live propio");
  const foreign = await promotion(theirs, "Live ajeno");
  await order(theirs, theirs.variants);
  // Their order also remembers a promotion with this business's id.
  await inStore(theirs, () => prisma.orderItem.updateMany({ data: { discounts: { promotion: { id: own, name: "Live propio", value: { kind: "percent", percent: 20 } }, manual: null } } }));

  const list = await listOf(mine, { search: "live" });
  expect(list).toMatchObject({ total: 1, counts: { active: 1, scheduled: 0, off: 0, ended: 0 }, rows: [{ promotion: { id: own }, orders: 0 }] });
  expect(await inStore(mine, () => discounts.find("promotion", foreign))).toMatchObject({ success: false, error: { code: "DISCOUNT_NOT_FOUND" } });
});
