import { randomUUID } from "node:crypto";
import { RouterContextProvider, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { afterAll, expect, test } from "vitest";
import { privateUserContext } from "@core/app/private-user-context";
import { action as charge } from "@core/app/routes/in-store-sale-charge";
import { loader as status } from "@core/app/routes/in-store-sale-status";
import { loader as variants } from "@core/app/routes/in-store-sale-variants";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, deleteSeededProducts, seedProduct, type SeedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { orders } from "@core/src/features/orders/composition";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderLineQuantity } from "@core/src/features/orders/domain/order-edit";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import type { VariantId } from "@core/src/features/products/domain/product";
import { permissionsOf, type ReadyAccess } from "@core/src/features/users";
import type { ChargeRequest, CatalogResponse } from "@shared/contracts/in-store-sales";
import type { CodeMatch } from "@shared/in-store-sale";

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await systemPrisma.$disconnect();
});

const person = async (companyId: string, name: string) => {
  const id = `in-store-${randomUUID()}` as UserId;
  await systemPrisma.user.create({ data: { id, name, email: `${id}@example.test`, emailVerified: true, companyId, companyRole: "seller" } });
  return id;
};

/** A store with Ana, who charges, Luis, who sells, an open register, «Efectivo» and «Tarjeta», and a polo of S/ 59 with 5 units. */
async function createStore() {
  const companyId = randomUUID() as CompanyId;
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "In store", country: "PE" } }); });
  const ana = await person(companyId, "Ana");
  const luis = await person(companyId, "Luis");
  const [cash, card] = [randomUUID(), randomUUID()];
  const add = (product: SeedProduct) => withTenantIsolation(companyId, async () => (await seedProduct(product)).variantIds);
  const [polo] = await add({ name: "Polo", variants: [{ sku: "Polo-M", salePrice: 59, stock: 5 }] });
  const shiftId = randomUUID() as RegisterShiftId;
  await withTenantIsolation(companyId, async () => {
    const at = new Date();
    for (const [position, id, kind, name] of [[0, cash, "cash", "Efectivo"], [1, card, "card", "Tarjeta"]] as const)
      await prisma.companyPaymentMethod.create({ data: { id, kind, name, nameKey: name.toLowerCase(), visibleToBuyers: false, position, details: {}, createdAt: at, updatedAt: at } });
    const opened = await cashRegister.openRegister({ shiftId, openingAmount: 50, branchId: null }, { companyId, userId: ana, currency: "PEN", permissions: permissionsOf("admin"), features: [] });
    if (!opened.success) throw new Error(opened.error.message);
  });
  cleanups.push(() => withTenantIsolation(companyId, async () => {
    await prisma.productCategory.deleteMany(); await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await deleteSeededProducts(); await prisma.order.deleteMany();
    await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany(); await prisma.companyPaymentMethod.deleteMany();
    await prisma.productPromotion.deleteMany(); await prisma.freeDelivery.deleteMany(); await prisma.customer.deleteMany();
    await systemPrisma.user.deleteMany({ where: { companyId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
  }));
  return { companyId, ana, luis, cash, card, shiftId, polo: polo!, add };
}
type Store = Awaited<ReturnType<typeof createStore>>;

function routeArgs(store: Store, url: string, init?: RequestInit, params: Record<string, string> = {}) {
  const context = new RouterContextProvider();
  context.set(privateUserContext, { permissions: permissionsOf("seller"), features: ["in_store_sales"], company: { id: store.companyId, country: "PE" }, user: { id: store.ana, name: "Ana" } } as unknown as ReadyAccess);
  return { context, params, request: new Request(`http://localhost${url}`, init) };
}

const saleOf = (store: Store, overrides: Partial<ChargeRequest> = {}): ChargeRequest => ({
  orderId: randomUUID(), shiftId: store.shiftId, sellerId: store.luis, items: [{ variantId: store.polo, quantity: 1 }],
  expectedTotal: { amount: 59, currency: "PEN" }, payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount: { amount: 59, currency: "PEN" } }],
  voucher: { kind: "none" }, ...overrides,
});

async function send(store: Store, sale: unknown) {
  const response = await withTenantIsolation(store.companyId, () => charge(routeArgs(store, "/in-store-sale/charge", { method: "POST", body: JSON.stringify(sale) }) as ActionFunctionArgs));
  return { status: response.status, body: await response.json() };
}
async function read(store: Store, orderId: string) {
  const response = await withTenantIsolation(store.companyId, () => status(routeArgs(store, `/in-store-sale/sales/${orderId}`, undefined, { orderId }) as LoaderFunctionArgs));
  return { status: response.status, body: await response.json() };
}
async function find<T>(store: Store, query: Record<string, string>): Promise<T> {
  const response = await withTenantIsolation(store.companyId, () => variants(routeArgs(store, `/in-store-sale/variants?${new URLSearchParams(query)}`) as LoaderFunctionArgs));
  expect(response.status).toBe(200);
  return await response.json() as T;
}
const recorded = (store: Store) => withTenantIsolation(store.companyId, async () => ({
  orders: await prisma.order.count(), payments: await prisma.payment.count(), movements: await prisma.stockMovement.count({ where: { kind: "sale" } }),
}));
const nothing = { orders: 0, payments: 0, movements: 0 };

test("a charge records order, payments, stock and shift together", async () => {
  const store = await createStore();
  const sale = saleOf(store, { payments: [
    { paymentId: randomUUID(), paymentMethodId: store.card, amount: { amount: 50, currency: "PEN" } },
    { paymentId: randomUUID(), paymentMethodId: store.cash, amount: { amount: 9, currency: "PEN" } }] });
  expect(await send(store, sale)).toEqual({ status: 201, body: { sale: { orderId: sale.orderId, number: 1001, total: { amount: 59, currency: "PEN" } } } });
  expect(await recorded(store)).toEqual({ orders: 1, payments: 2, movements: 1 });
  await withTenantIsolation(store.companyId, async () => {
    expect(await prisma.order.findFirstOrThrow({ where: { id: sale.orderId } })).toMatchObject({ registerShiftId: store.shiftId, sellerId: store.luis, cashierId: store.ana, deliveryStatus: "delivered" });
  });
  expect(await read(store, sale.orderId)).toEqual({ status: 200, body: { sale: { orderId: sale.orderId, number: 1001, total: { amount: 59, currency: "PEN" } } } });
  expect((await read(store, randomUUID())).status).toBe(404);
});

test("an in-store sale with «Sin comprobante» leaves no document request, document or notice", async () => {
  const store = await createStore();
  await withTenantIsolation(store.companyId, () => orders.automaticIssue.saveSince(new Date()));
  expect((await send(store, saleOf(store))).status).toBe(201);
  expect(await withTenantIsolation(store.companyId, async () => [await prisma.orderDocumentRequest.count(), await prisma.saleDocument.count(), await prisma.teamNotice.count()])).toEqual([0, 0, 0]);
});

test("the change is not recorded", async () => {
  const store = await createStore();
  // The request has no field for the amount received: an extra one is refused, and the payment is the amount charged.
  const sale = saleOf(store);
  expect((await send(store, { ...sale, received: { amount: 100, currency: "PEN" } })).status).toBe(400);
  expect((await send(store, sale)).status).toBe(201);
  await withTenantIsolation(store.companyId, async () => {
    expect((await prisma.payment.findMany()).map((payment) => Number(payment.amount))).toEqual([59]);
  });
});

/** A promotion of 20 % on a product with a price by quantity, and a free delivery from S/ 1, all active. */
async function promotedProduct(store: Store) {
  const productId = randomUUID();
  const [variantId] = await store.add({ id: productId, name: "Casaca", variants: [{ salePrice: 60, stock: 10, volumePrices: [{ minQuantity: 3, unitPrice: 50 }] }] });
  await withTenantIsolation(store.companyId, async () => {
    const period = { currency: "PEN", startsOn: new Date("2020-01-01"), endsOn: new Date("2099-12-31"), createdAt: new Date() };
    const promotion = await prisma.productPromotion.create({ data: { id: randomUUID(), name: "Casacas 20", percent: 20, ...period } });
    await prisma.productPromotionProduct.create({ data: { promotionId: promotion.id, productId } });
    await prisma.freeDelivery.create({ data: { id: randomUUID(), name: "Desde 1", minimum: 1, allZones: true, ...period } });
  });
  return variantId! as VariantId;
}
const storedDiscounts = (store: Store, orderId: string) => withTenantIsolation(store.companyId, async () => ({
  order: await prisma.order.findFirstOrThrow({ where: { id: orderId }, select: { discount: true, discountAmount: true, freeDelivery: true } }),
  items: await prisma.orderItem.findMany({ where: { orderId }, select: { unitPrice: true, subtotal: true, discounts: true, orderDiscountShare: true } }),
}));

test("a product in promotion is charged its price by quantity, without discounts or free delivery", async () => {
  const store = await createStore();
  const jacket = await promotedProduct(store);
  const amount = { amount: 150, currency: "PEN" as const };
  const sale = saleOf(store, { items: [{ variantId: jacket, quantity: 3 }], expectedTotal: amount,
    payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount }] });
  expect((await send(store, sale)).status).toBe(201);
  const stored = await storedDiscounts(store, sale.orderId);
  expect(stored.order).toMatchObject({ discount: null, freeDelivery: null });
  expect(Number(stored.order.discountAmount)).toBe(0);
  expect(stored.items.map((item) => [Number(item.unitPrice), Number(item.subtotal), item.discounts, Number(item.orderDiscountShare)])).toEqual([[50, 150, null, 0]]);
});

test("editing an in-store sale gives it no promotion and refuses a manual discount", async () => {
  const store = await createStore();
  const jacket = await promotedProduct(store);
  const amount = { amount: 60, currency: "PEN" as const };
  const sale = saleOf(store, { items: [{ variantId: jacket, quantity: 1 }], expectedTotal: amount,
    payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount }] });
  expect((await send(store, sale)).status).toBe(201);
  const orderId = sale.orderId as OrderId;
  const access = { companyId: store.companyId, userId: store.ana, userName: "Ana", discountAuthority: "unlimited" as const };
  await withTenantIsolation(store.companyId, async () => {
    const found = await orders.getAggregate(orderId, access);
    if (!found.success) throw new Error(found.error.message);
    const revisions = orders.revisions(found.data);
    const manual = { value: { kind: "percent" as const, percent: 10 }, reason: null };
    expect(await orders.edit({ orderId, items: { base: revisions.items, lines: [{ variantId: jacket, quantity: 1 as OrderLineQuantity, discount: manual }] } }, access))
      .toMatchObject({ success: false, error: { code: "DELIVERY_LOCKED" } });
    expect(await orders.edit({ orderId, items: { base: revisions.items, lines: [{ variantId: jacket, quantity: 1 as OrderLineQuantity }], orderDiscount: manual } }, access))
      .toMatchObject({ success: false, error: { code: "DELIVERY_LOCKED" } });
    expect(await orders.edit({ orderId, customer: { base: revisions.customer, value: { name: "Carla" as BuyerName, phone: "+51977909427" as PhoneNumber } } }, access))
      .toMatchObject({ success: true, data: { order: { total: amount } } });
  });
  const stored = await storedDiscounts(store, orderId);
  expect(stored.order).toMatchObject({ discount: null, freeDelivery: null });
  expect(stored.items.map((item) => [Number(item.unitPrice), item.discounts])).toEqual([[60, null]]);
});

test("a short product records nothing", async () => {
  const store = await createStore();
  const [cap] = await store.add({ name: "Gorra", variants: [{ salePrice: 30, stock: 0 }] });
  const sale = saleOf(store, { items: [{ variantId: store.polo, quantity: 6 }, { variantId: cap!, quantity: 1 }], expectedTotal: { amount: 384, currency: "PEN" },
    payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount: { amount: 384, currency: "PEN" } }] });
  expect(await send(store, sale)).toEqual({ status: 422, body: { error: { code: "INSUFFICIENT_STOCK", lines: [{ variantId: store.polo, available: 5 }, { variantId: cap, available: 0 }] } } });
  expect(await recorded(store)).toEqual(nothing);
});

test("a total that changed is answered with the new prices", async () => {
  const store = await createStore();
  await withTenantIsolation(store.companyId, async () => { await prisma.productVariant.update({ where: { id: store.polo }, data: { salePrice: 65 } }); });
  expect(await send(store, saleOf(store))).toMatchObject({ status: 409, body: { error: { code: "TOTAL_CHANGED", total: { amount: 65 }, lines: [{ variantId: store.polo, unitPrice: { amount: 65 } }] } } });
  expect(await recorded(store)).toEqual(nothing);
});

test("a charge on a closed shift is refused", async () => {
  const store = await createStore();
  await withTenantIsolation(store.companyId, async () => {
    await prisma.registerShift.update({ where: { id: store.shiftId }, data: { closedAt: new Date(), closedByUserId: store.ana, countedAmount: 50, expectedCash: 50, difference: 0, summary: { version: 1 } } });
  });
  expect(await send(store, saleOf(store))).toEqual({ status: 409, body: { error: { code: "REGISTER_CLOSED" } } });
  expect(await recorded(store)).toEqual(nothing);
});

test("the same order id charges once", async () => {
  const store = await createStore();
  const sale = saleOf(store);
  const answers = await Promise.all([send(store, sale), send(store, sale)]);
  expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
  expect(answers.find((answer) => answer.status === 409)!.body).toEqual({ error: { code: "ORDER_ALREADY_EXISTS" } });
  expect(await recorded(store)).toEqual({ orders: 1, payments: 1, movements: 1 });
});

test("a charge with another company's shift, seller or method is refused", async () => {
  const store = await createStore();
  const other = await createStore();
  const amount = { amount: 59, currency: "PEN" as const };
  expect((await send(store, saleOf(store, { shiftId: other.shiftId }))).body).toEqual({ error: { code: "REGISTER_CLOSED" } });
  expect((await send(store, saleOf(store, { sellerId: other.luis }))).body).toEqual({ error: { code: "SELLER_NOT_ACTIVE" } });
  expect((await send(store, saleOf(store, { payments: [{ paymentId: randomUUID(), paymentMethodId: other.cash, amount }] }))).body)
    .toEqual({ error: { code: "PAYMENT_METHOD_NOT_FOUND", paymentMethodId: other.cash } });
  await withTenantIsolation(store.companyId, async () => { await prisma.companyPaymentMethod.update({ where: { id: store.cash }, data: { deletedAt: new Date() } }); });
  expect((await send(store, saleOf(store))).body).toEqual({ error: { code: "PAYMENT_METHOD_NOT_FOUND", paymentMethodId: store.cash } });
  expect(await recorded(store)).toEqual(nothing);
});

test("a code finds its variant ignoring case and spaces", async () => {
  const store = await createStore();
  const { match } = await find<{ match: CodeMatch }>(store, { code: "  pOLO-m " });
  expect(match).toMatchObject({ status: "sellable", variant: { variantId: store.polo, sku: "Polo-M", unitPrice: { amount: 59 }, available: 5 } });
});

test("a partial code finds nothing", async () => {
  const store = await createStore();
  for (const code of ["Polo", "Polo-", "%", "Polo-MM"]) expect(await find(store, { code })).toEqual({ match: null });
});

test("a hidden product can be sold and a deactivated variant cannot", async () => {
  const store = await createStore();
  const [hidden] = await store.add({ name: "Medias", hidden: true, variants: [{ sku: "MED-1", salePrice: 10, stock: 3 }] });
  await store.add({ name: "Chompa", variants: [{ sku: "CHO-M", attributes: { Talla: "M" }, status: "inactive" }] });
  expect(await find(store, { code: "MED-1" })).toMatchObject({ match: { status: "sellable", variant: { variantId: hidden } } });
  expect(await find(store, { code: "cho-m" })).toEqual({ match: { status: "deactivated", name: "Chompa · M" } });
  const { products } = await find<CatalogResponse>(store, { text: "" });
  expect(products.map((product) => product.name)).toEqual(["Medias", "Polo"]);
  expect(products[0]!.variants.map((variant) => variant.variantId)).toEqual([hidden]);
});

test("the catalog gives a product once with its options in saved order and every variant it can sell", async () => {
  const store = await createStore();
  const attributes = (color: string, size: string) => ({ Color: color, Talla: size });
  const ids = await store.add({ name: "Zapatilla", options: [{ name: "Color", values: ["Negro", "Blanco", "Azul"] }, { name: "Talla", values: ["40", "38"] }], variants: [
    { attributes: attributes("Blanco", "38"), sku: "ZAP-UNO", salePrice: 80, stock: 2 }, { attributes: attributes("Negro", "38"), salePrice: 85 },
    { attributes: attributes("Negro", "40"), salePrice: 80, stock: 500 }, { attributes: attributes("Azul", "40"), status: "inactive" }] });
  const { products, next, categories } = await find<CatalogResponse>(store, { text: " zap-u " });
  expect({ next, categories }).toEqual({ next: null, categories: [] });
  expect(products).toMatchObject([{ name: "Zapatilla", imageUrl: null, options: [{ name: "Color", values: ["Negro", "Blanco"] }, { name: "Talla", values: ["40", "38"] }],
    variants: [{ variantId: ids[2], available: 99, unitPrice: { amount: 80, currency: "PEN" } }, { variantId: ids[1], available: 0 }, { variantId: ids[0], available: 2, sku: "ZAP-UNO" }] }]);
  expect((await find<CatalogResponse>(store, { text: "%" })).products).toEqual([]);
  // Another company's products never appear.
  expect((await find<CatalogResponse>(await createStore(), { text: "zapa" })).products).toEqual([]);
});

test("the catalog arrives in parts without repeating or skipping a product", async () => {
  const store = await createStore();
  // The same name twice around the cut, so the order needs more than the name.
  for (let index = 0; index < 42; index += 1) await store.add({ name: `Gorra ${String(Math.floor(index / 2)).padStart(2, "0")}`, variants: [{ salePrice: 20, stock: index === 5 ? 0 : 1 }] });
  const first = await find<CatalogResponse>(store, { text: "gorra" });
  expect(first.products).toHaveLength(40);
  expect(first.next).toBe(first.products.at(-1)!.productId);
  const last = await find<CatalogResponse>(store, { text: "gorra", after: first.next! });
  expect(last).toMatchObject({ next: null, categories: null });
  const all = [...first.products, ...last.products];
  expect(new Set(all.map((product) => product.productId)).size).toBe(42);
  expect(all.map((product) => product.name)).toEqual(all.map((product) => product.name).toSorted());
});

test("the catalog filters by a category and offers only the categories with something to sell", async () => {
  const store = await createStore();
  const [polos, abrigos, vacia] = [randomUUID(), randomUUID(), randomUUID()];
  const [coat, old] = [randomUUID(), randomUUID()];
  await store.add({ id: coat, name: "Casaca", hidden: true });
  await store.add({ id: old, name: "Parka", variants: [{ status: "inactive" }] });
  await withTenantIsolation(store.companyId, async () => {
    const polo = await prisma.productVariant.findFirstOrThrow({ where: { id: store.polo } });
    for (const [id, name] of [[polos, "Polos"], [abrigos, "abrigos"], [vacia, "Vacía"]] as const) await prisma.productCategory.create({ data: { id, name, normalizedName: name.toLowerCase() } });
    await prisma.productCategoryAssignment.createMany({ data: [{ productId: polo.productId, categoryId: polos, position: 0 }, { productId: coat, categoryId: abrigos, position: 0 }, { productId: old, categoryId: vacia, position: 0 }] });
  });
  const found = await find<CatalogResponse>(store, { text: "", category: abrigos });
  expect(found.products.map((product) => product.name)).toEqual(["Casaca"]);
  expect(found.categories).toEqual([{ id: abrigos, name: "abrigos" }, { id: polos, name: "Polos" }]);
  expect((await find<CatalogResponse>(store, { text: "polo", category: abrigos })).products).toEqual([]);
});
