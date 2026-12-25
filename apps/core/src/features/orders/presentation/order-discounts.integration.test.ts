import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { FreeDeliveryTerms } from "@shared/discounts";
import { findOrderAggregate, saveDelivery, saveItemChanges } from "@core/src/features/orders/infrastructure/order-repository";
import type { CompanyId, ManualDiscount, OrderId, OrderItemId } from "@core/src/features/orders/domain/order";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import { orderStateMachine, settleFreeDelivery, type DeliverySnapshot, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { orderDeliveryRoutes } from "@core/src/features/orders/presentation/order-delivery-routes";
import { orderRoutes } from "@core/src/features/orders/presentation/api-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";

const companyId = randomUUID(), sellerId = randomUUID(), productId = randomUUID(), variantId = randomUUID(), promotionId = randomUUID();
const company = companyId as CompanyId;
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const reads = { "x-order-discounts": "1" };
let server: Server;
let base = "";

beforeAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Discounts test", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await seedProduct({ id: productId, name: "Polo", qrCode: productId, variants: [{ id: variantId, sku: `SKU-${variantId}`, salePrice: 50, qrCode: variantId, stock: 20n }] });
    await prisma.productPromotion.create({ data: { id: promotionId, name: "Polos 20", percent: 20, currency: "PEN",
      startsOn: new Date("2020-01-01"), endsOn: new Date("2099-12-31"), createdAt: new Date() } });
    await prisma.productPromotionProduct.create({ data: { promotionId, productId } });
  });
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.auth = { permissions: permissionsOf("admin"), features: [], company: { id: companyId, country: "PE" }, user: { id: sellerId } };
    void withTenantIsolation(companyId, async () => next());
  });
  app.use("/api/orders", orderRoutes);
  app.use("/api/orders", orderDeliveryRoutes);
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a port");
  base = `http://127.0.0.1:${address.port}/api/orders`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.productPromotion.deleteMany();
    await deleteSeededProducts();
    await systemPrisma.user.delete({ where: { id: sellerId } });
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
});

const get = async (path: string, headers: Record<string, string> = {}) => {
  const response = await fetch(`${base}${path}`, { headers });
  return { status: response.status, body: await response.json() };
};
const create = async (body: object) => {
  const response = await fetch(base, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: randomUUID(), items: [{ variantId, quantity: 2 }], ...body }) });
  return { status: response.status, body: await response.json() };
};

test("the header decides the order, the catalog and the variant prices a client gets", async () => {
  const created = await create({});
  expect(created).toMatchObject({ status: 201, body: { itemsTotal: pen(80), total: pen(80), items: [{ unitPrice: pen(40), subtotal: pen(80) }] } });
  expect(created.body).not.toHaveProperty("discounts");
  expect(created.body.items[0]).not.toHaveProperty("discounts");

  expect(await get(`/${created.body.id}/aggregate`, reads)).toMatchObject({ status: 200, body: { itemsTotal: pen(80), total: pen(80),
    items: [{ unitPrice: pen(40) }],
    discounts: { lines: [{ itemId: created.body.items[0].id, regularUnitPrice: pen(50), promotion: { id: promotionId }, manual: null }], order: null, freeDelivery: null } } });
  const stored = await withTenantIsolation(companyId, async () => await prisma.orderItem.findMany({ where: { orderId: created.body.id } }));
  expect(stored.map((item) => item.regularUnitPrice?.toNumber())).toEqual([50]);

  const catalog = await get(`/catalog?variantIds=${variantId}`);
  expect(catalog.body[0].variants[0].price).toBe(40);
  expect(catalog.body[0]).not.toHaveProperty("promotions");
  expect((await get(`/catalog?variantIds=${variantId}`, reads)).body[0]).toMatchObject({ promotions: [{ id: promotionId }], variants: [{ price: 50 }] });

  expect((await get(`/variant-prices?variantIds=${variantId}`)).body).toEqual([{ variantId, salePrice: pen(40), volumePrices: [] }]);
  expect((await get(`/variant-prices?variantIds=${variantId}`, reads)).body).toMatchObject([{ salePrice: pen(50), promotions: [{ id: promotionId }] }]);
});

test("an installed app creates a sale in promotion paid in full", async () => {
  const sale = await create({ payments: [{ paymentId: randomUUID(), amount: pen(80), method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false }] });
  expect(sale).toMatchObject({ status: 201, body: { total: pen(80), paymentStatus: "paid", balanceDue: pen(0) } });
});

test("an order with a line discount, an order discount and a given delivery reads back as it was saved", async () => {
  const created = await create({});
  const id = created.body.id as OrderId;
  const read = () => withTenantIsolation(companyId, async () => {
    const found = await findOrderAggregate(id, company);
    if (!found.success || !found.data) throw new Error("Expected the order");
    return found.data;
  });
  const manual: ManualDiscount = { value: { kind: "percent", percent: 10 }, reason: "frequent buyer", givenBy: { userId: sellerId, name: "Seller" } };
  const zoneId = randomUUID();
  const free: FreeDeliveryTerms = { id: randomUUID(), name: "Desde 60", minimum: pen(60), zones: { kind: "all" } };
  const home = { method: "home", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } },
    destination: { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", address: "Jr. 1", instructions: null },
    pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null },
    recordedBy: { kind: "seller", userId: sellerId } } as unknown as DeliverySnapshot;

  const plain = await read();
  const discounted = orderStateMachine.appendItems({ ...plain, discounts: { order: { ...manual, amount: pen(0) }, freeDelivery: null } }, [], () => randomUUID() as OrderItemId);
  if (!discounted.success) throw new Error("Expected the order discount");
  await withTenantIsolation(companyId, async () => {
    expect(await withinTransaction(() => saveItemChanges(discounted.data, { added: [], updated: [], removedItemIds: [] }))).toEqual(ok(null));
  });
  const delivered = orderStateMachine.setDelivery(await read(), { resolved: { delivery: home, cost: pen(10), zoneId, dispatch: null } });
  if (!delivered.success) throw new Error("Expected the delivery");
  const save = (order: OrderAggregate) => withTenantIsolation(companyId, () => withinTransaction(async () => { await saveDelivery(id, company, order); return ok(null); }));
  await save(delivered.data);
  const reference = await read();
  expect(reference).toMatchObject({ total: pen(82), deliveryZoneId: zoneId, discounts: { order: { ...manual, amount: pen(8) }, freeDelivery: null },
    items: [{ discounts: { regularUnitPrice: pen(50), promotion: { id: promotionId }, orderShare: pen(8) } }] });
  expect(orderRevisions(reference).items).toBe(orderRevisions(delivered.data).items);

  const given = settleFreeDelivery(reference, [free]);
  if (!given.success) throw new Error("Expected the free delivery");
  await save(given.data);
  expect(await read()).toMatchObject({ total: pen(72), deliveryCost: pen(10), deliveryCharge: pen(0), discounts: { freeDelivery: free } });

  const installed = await get(`/${id}/aggregate`);
  expect(installed.body).toMatchObject({ itemsTotal: pen(72), total: pen(72) });
  expect(installed.body).not.toHaveProperty("discounts");
  expect(installed.body).not.toHaveProperty("deliveryZoneId");
  expect((await get(`/${id}/aggregate`, reads)).body).toMatchObject({ itemsTotal: pen(80), total: pen(72), discounts: { order: { amount: pen(8) }, freeDelivery: { given: pen(10) } } });
});
