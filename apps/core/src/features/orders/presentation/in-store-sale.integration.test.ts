import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { paymentMethodsResponseSchema, webPaymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import { listOrderAggregatesResponseSchema, orderAggregateSchema, orderPaymentMethodsResponseSchema } from "@shared/contracts/orders";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { listConfiguredStockMovements } from "@core/src/composition/stock-movements";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { createConfiguredOrder, orders } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { VariantId } from "@core/src/features/products/domain/product";
import { mainStock } from "@core/tests/support/main-stock";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("In-store sale test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const cleanups: (() => Promise<void>)[] = [];

const call = (path: string, cookie: string, input?: unknown, method?: string) => fetch(`${base}${path}`, { method: method ?? (input === undefined ? "GET" : "POST"),
  headers: { origin, cookie, ...(input === undefined ? {} : { "content-type": "application/json" }) }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });

/** A store whose register Ana (signed in) opened, with Luis to sell, a product of S/ 95 and a «Tarjeta» method. */
async function createStore() {
  const companyId = randomUUID() as CompanyId;
  const email = `in-store-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "In store", country: "PE" } }); });
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ name: "Ana", email, password }) });
  expect(signup.status).toBe(200);
  const ana = (await signup.json()).user.id as UserId;
  await systemPrisma.user.update({ where: { id: ana }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("In-store sale test session missing");
  const luis = `in-store-luis-${randomUUID()}` as UserId;
  await systemPrisma.user.create({ data: { id: luis, name: "Luis", email: `${luis}@example.test`, emailVerified: true, companyId, companyRole: "seller" } });
  const variantId = await withTenantIsolation(companyId, async () => (await seedProduct({ name: "Camisa", variants: [{ attributes: { Talla: "M" }, salePrice: 95, stock: 50 }] })).variantIds[0]! as VariantId);
  const card = randomUUID() as PaymentMethodId;
  await withTenantIsolation(companyId, async () => {
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: card, kind: "card", name: "Tarjeta", nameKey: "tarjeta", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } });
  });
  const shiftId = randomUUID() as RegisterShiftId;
  const opened = await withTenantIsolation(companyId, () => cashRegister.openRegister({ shiftId, openingAmount: 50, branchId: null }, { companyId, userId: ana, currency: "PEN", permissions: permissionsOf("admin"), features: [] }));
  if (!opened.success) throw new Error(opened.error.message);
  cleanups.push(async () => {
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await deleteSeededProducts(); await prisma.order.deleteMany();
      await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany(); await prisma.companyPaymentMethod.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  });
  return { companyId, cookie, ana, luis, variantId, card, shiftId };
}
type Store = Awaited<ReturnType<typeof createStore>>;

/** Luis sells one shirt, Ana charges it by card and it leaves with the customer. */
function sell(store: Store, expected = 95) {
  const orderId = randomUUID() as OrderId;
  return withTenantIsolation(store.companyId, async () => ({ orderId, result: await createConfiguredOrder({ place: { kind: "main" }, id: orderId, pricing: "regular",
    items: [{ variantId: store.variantId, quantity: 1 as PositiveInteger }],
    inStore: { shiftId: store.shiftId, sellerId: store.luis, expectedTotal: { amount: expected, currency: "PEN" } },
    payments: [{ paymentId: randomUUID() as PaymentId, amount: { amount: 95, currency: "PEN" }, choice: { kind: "listed", paymentMethodId: store.card }, deductStockIfPartial: false }],
    deliverImmediately: true }, { companyId: store.companyId, userId: store.ana }) }));
}
async function completedSale(store: Store) {
  const { orderId, result } = await sell(store);
  if (!result.success) throw new Error(result.error.message);
  return orderId;
}
const listed = async (store: Store, sources: ("manual" | "in_store")[]) => {
  const page = await withTenantIsolation(store.companyId, () => orders.listAggregates({ page: 1, customer: { kind: "all" }, sources }, { companyId: store.companyId, userId: store.ana }));
  if (!page.success) throw new Error(page.error.message);
  return page.data.items.map((order) => order.id);
};

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

test("an order that fails its expected total stores nothing", async () => {
  const store = await createStore();
  const { result } = await sell(store, 89);
  expect(result).toMatchObject({ success: false, error: { code: "TOTAL_CHANGED", total: { amount: 95, currency: "PEN" }, lines: [{ variantId: store.variantId, subtotal: { amount: 95 } }] } });
  await withTenantIsolation(store.companyId, async () => {
    expect([await prisma.order.count(), await prisma.orderItem.count(), await prisma.payment.count(), await prisma.stockMovement.count({ where: { kind: "sale" } })]).toEqual([0, 0, 0, 0]);
  });
});

test("an order cannot have a shift without a cashier", async () => {
  const store = await createStore();
  const orderId = await completedSale(store);
  await withTenantIsolation(store.companyId, async () => {
    expect(await prisma.order.findFirstOrThrow({ where: { id: orderId } })).toMatchObject({ registerShiftId: store.shiftId, cashierId: store.ana, sellerId: store.luis });
    await expect(prisma.order.update({ where: { id: orderId }, data: { cashierId: null } })).rejects.toThrow();
  });
});

test("the manual origin filter leaves in-store sales out", async () => {
  const store = await createStore();
  const orderId = await completedSale(store);
  expect(await listed(store, ["manual"])).toEqual([]);
  expect(await listed(store, ["in_store"])).toEqual([orderId]);
});

test("the stock movement of an in-store sale names its seller", async () => {
  const store = await createStore();
  await completedSale(store);
  const page = await withTenantIsolation(store.companyId, async () => listConfiguredStockMovements({ variantId: null, kind: "sale", page: 1 }, { companyId: store.companyId, userId: store.ana }, (await mainStock()).scope));
  expect(page).toMatchObject({ success: true, data: { items: [{ saleOrigin: "in_store", actor: { kind: "user", userId: store.luis, name: "Luis" } }] } });
});

test("the sales summary adds card payments under their name", async () => {
  const store = await createStore();
  await completedSale(store);
  const summary = await withTenantIsolation(store.companyId, () => orders.summarizeSales({ current: { from: new Date(Date.now() - 3_600_000), before: new Date(Date.now() + 3_600_000) },
    previous: { from: new Date(Date.now() - 7_200_000), before: new Date(Date.now() - 3_600_000) } }, { companyId: store.companyId, userId: store.ana }));
  expect(summary).toMatchObject({ success: true, data: { current: [{ receivedBy: [{ method: "card", paymentMethodName: "Tarjeta", amount: { amount: 95 } }] }] } });
});

test("an installed app parses an in-store sale paid by card", async () => {
  const store = await createStore();
  const orderId = await completedSale(store);
  const aggregate = orderAggregateSchema.parse(await (await call(`/api/orders/${orderId}/aggregate`, store.cookie)).json());
  expect(aggregate.payments).toMatchObject([{ status: "confirmed", method: "digital_wallet" }]);
  const list = listOrderAggregatesResponseSchema.parse(await (await call("/api/orders/mixed?page=1", store.cookie)).json());
  expect(list.items).toMatchObject([{ id: orderId, source: "manual" }]);
  const methods = orderPaymentMethodsResponseSchema.parse(await (await call(`/api/orders/${orderId}/payment-methods`, store.cookie)).json());
  expect(methods.payments).toMatchObject([{ kind: "digital_wallet", paymentMethod: { id: store.card, name: "Tarjeta" } }]);
});

test("an installed app never receives a card in the method list", async () => {
  const store = await createStore();
  const installed = paymentMethodsResponseSchema.parse(await (await call("/api/company/payment-methods", store.cookie)).json());
  expect(installed.methods).toEqual([]);
  const web = webPaymentMethodsResponseSchema.parse(await (await call("/api/company/payment-methods?include=card", store.cookie)).json());
  expect(web.methods).toMatchObject([{ id: store.card, kind: "card", name: "Tarjeta" }]);
});

test("making a card visible to buyers is refused as for cash", async () => {
  const store = await createStore();
  const refused = await call(`/api/company/payment-methods/${store.card}/visibility`, store.cookie, { visibleToBuyers: true }, "PUT");
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "INVALID_INPUT" });
});

test("reordering answers the whole list, cards included", async () => {
  const store = await createStore();
  const cash = randomUUID();
  await withTenantIsolation(store.companyId, async () => {
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: cash, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 1, details: {}, createdAt: at, updatedAt: at } });
  });
  const reordered = await call("/api/company/payment-methods/order", store.cookie, { ids: [cash, store.card] }, "PUT");
  expect(reordered.status).toBe(200);
  expect(webPaymentMethodsResponseSchema.parse(await reordered.json()).methods.map((method) => method.id)).toEqual([cash, store.card]);
});
