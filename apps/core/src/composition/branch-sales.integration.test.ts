import { randomUUID } from "node:crypto";
import { RouterContextProvider, type ActionFunctionArgs, type LoaderFunctionArgs, type MiddlewareFunction } from "react-router";
import { afterAll, expect, test } from "vitest";
import { branchesHeader } from "@shared/contracts/branches";
import type { CompanyId, UserId } from "@shared/identity";
import { app } from "@core/src/app";
import { middleware } from "@core/app/private-access";
import { action as charge } from "@core/app/routes/in-store-sale-charge";
import { loader as variants } from "@core/app/routes/in-store-sale-variants";
import { loader as registerData, action as registerAction } from "@core/app/routes/cash-register-data";
import { replaceAssignments } from "@core/src/features/branches/infrastructure/assignment-repository";
import { branchesFeature, inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { mainStock } from "@core/tests/support/main-stock";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const companyIds: CompanyId[] = [];
const userIds: string[] = [];
const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

type Person = Readonly<{ userId: UserId; cookie: string }>;

async function person(companyId: CompanyId, name: string, companyRole: "admin" | "seller"): Promise<Person> {
  const email = `branch-sales-${randomUUID()}@example.test`;
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name, email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as UserId;
  userIds.push(userId);
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  return { userId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

/**
 * A store with the branches «Principal», «Miraflores» and «Surco», each on its warehouse with 5, 3 and 1 polos of S/ 59.
 * Ana sells in Miraflores, Luis in Miraflores and Surco, and Rosa, the administrator, in all.
 */
async function createStore() {
  const companyId = randomUUID() as CompanyId;
  companyIds.push(companyId);
  const [cash, variantId] = [randomUUID(), randomUUID() as VariantId];
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  await run(async () => {
    await createTestCompany({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    await seedProduct({ name: "Polo", variants: [{ id: variantId, sku: "Polo-M", salePrice: 59, stock: 5 }] });
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: cash, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } });
  });
  await switches.setFeature(companyId, inStoreSalesFeature, true);
  await switches.setFeature(companyId, branchesFeature, true);
  const rosa = await person(companyId, "Rosa", "admin");
  const ana = await person(companyId, "Ana", "seller");
  const luis = await person(companyId, "Luis", "seller");
  const branch = (name: string, stock: number) => run(async () => {
    const warehouseId = (await prisma.warehouse.create({ data: { id: randomUUID(), name, nameKey: name.toLowerCase() } })).id as WarehouseId;
    const id = (await prisma.branch.create({ data: { id: randomUUID(), name, nameKey: name.toLowerCase(), warehouseId, isMain: false } })).id;
    const counted = await withinTransaction(() => setVariantStock({ warehouseId, counts: [{ variantId, stock }] }, { companyId, userId: rosa.userId }, setVariantStockDependencies));
    expect(counted.success).toBe(true);
    return { id, warehouseId };
  });
  const miraflores = await branch("Miraflores", 3);
  const surco = await branch("Surco", 1);
  await run(async () => {
    await replaceAssignments(companyId, ana.userId, { branchIds: [miraflores.id], warehouseIds: [] });
    await replaceAssignments(companyId, luis.userId, { branchIds: [miraflores.id, surco.id], warehouseIds: [] });
  });
  const main = await run(async () => (await mainStock()).warehouseId);
  const stock = () => run(async () => {
    const rows = await prisma.warehouseStock.findMany({ where: { variantId } });
    return [main, miraflores.warehouseId, surco.warehouseId].map((id) => Number(rows.find((row) => row.warehouseId === id)?.quantity ?? 0n));
  });
  return { companyId, cash, variantId, rosa, ana, luis, miraflores: miraflores.id, surco: surco.id, run, stock };
}
type Store = Awaited<ReturnType<typeof createStore>>;

type Route = (args: LoaderFunctionArgs & ActionFunctionArgs) => unknown;

/** The route behind the real session guard, as the server runs it. */
async function visit(who: Person, path: string, route: Route, init: Readonly<{ method?: string; body?: string }> = {}) {
  const request = new Request(`http://localhost/es-PE${path}`, { ...init, headers: { cookie: who.cookie, origin,
    ...init.body === undefined ? {} : { "content-type": "application/json" } } });
  const args = { request, context: new RouterContextProvider(), params: {} } as unknown as LoaderFunctionArgs & ActionFunctionArgs;
  const guard = middleware[0] as MiddlewareFunction<unknown>;
  const response = await guard(args, async () => await route(args)) as Response;
  return { status: response.status, body: await response.json() };
}
const data = (who: Person, body: object) => visit(who, "/cash-register/data", registerAction, { method: "POST", body: JSON.stringify(body) });
const register = (who: Person, branchId: string) => visit(who, `/cash-register/data?branch=${branchId}`, registerData);
async function openRegister(who: Person, branchId: string) {
  const shiftId = randomUUID();
  expect((await data(who, { intent: "open", shiftId, openingAmount: 50, branchId })).status).toBe(200);
  return shiftId;
}
const sell = (who: Person, store: Store, shiftId: string, quantity = 1) => {
  const amount = { amount: 59 * quantity, currency: "PEN" };
  return visit(who, "/in-store-sale/charge", charge, { method: "POST", body: JSON.stringify({ orderId: randomUUID(), shiftId, sellerId: who.userId,
    items: [{ variantId: store.variantId, quantity }], expectedTotal: amount, payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount }], voucher: { kind: "none" } }) });
};

/** A request to the API; `branches: false` is an installed app, which sends no `x-branches`. */
async function api(who: Person, path: string, { branches = true, body }: Readonly<{ branches?: boolean; body?: object }> = {}) {
  const response = await fetch(`${base}${path}`, { method: body ? "POST" : "GET", headers: { ...json, cookie: who.cookie, ...branches ? { [branchesHeader]: "1" } : {} },
    ...body ? { body: JSON.stringify(body) } : {} });
  return { status: response.status, body: await response.json() };
}
const orderOf = (store: Store, branchId?: string) => ({ id: randomUUID(), items: [{ variantId: store.variantId, quantity: 1 }], ...branchId ? { branchId } : {} });

afterAll(async () => {
  for (const companyId of companyIds) {
    await switches.setFeature(companyId, inStoreSalesFeature, false);
    await switches.setFeature(companyId, branchesFeature, false);
  }
  for (const companyId of companyIds) await withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await deleteSeededProducts(); await prisma.order.deleteMany();
    await prisma.registerExpense.deleteMany(); await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany();
    await prisma.companyPaymentMethod.deleteMany(); await prisma.branchAssignment.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { id: { in: userIds } } });
  for (const companyId of companyIds) await withTenantIsolation(companyId, async () => {
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

test("each branch has its own open shift", async () => {
  const store = await createStore();
  const miraflores = await openRegister(store.rosa, store.miraflores);
  const surco = await openRegister(store.rosa, store.surco);
  expect((await register(store.rosa, store.miraflores)).body).toMatchObject({ status: "open", shift: { id: miraflores } });
  expect((await register(store.rosa, store.surco)).body).toMatchObject({ status: "open", shift: { id: surco } });
  expect(await data(store.rosa, { intent: "open", shiftId: randomUUID(), openingAmount: 10, branchId: store.surco })).toMatchObject({ status: 409, body: { error: { code: "SHIFT_ALREADY_OPEN" } } });
  // With several branches and none named there is no register to read.
  expect(await visit(store.rosa, "/cash-register/data", registerData)).toMatchObject({ status: 400, body: { error: { code: "BRANCH_REQUIRED" } } });
  expect((await sell(store.rosa, store, surco)).status).toBe(201);
  expect(await store.stock()).toEqual([5, 3, 0]);
  // Short of stock, the units are those of the shift's branch, not the business's.
  expect(await sell(store.rosa, store, miraflores, 4)).toMatchObject({ status: 422, body: { error: { code: "INSUFFICIENT_STOCK", lines: [{ variantId: store.variantId, available: 3 }] } } });
});

test("a seller cannot charge, open, spend or close in another branch", async () => {
  const store = await createStore();
  const refused = { status: 409, body: { error: { code: "BRANCH_NOT_ALLOWED" } } };
  expect(await data(store.ana, { intent: "open", shiftId: randomUUID(), openingAmount: 50, branchId: store.surco })).toMatchObject(refused);
  const shiftId = await openRegister(store.luis, store.surco);
  expect(await register(store.ana, store.surco)).toMatchObject(refused);
  expect(await sell(store.ana, store, shiftId)).toMatchObject(refused);
  expect(await data(store.ana, { intent: "expense", expenseId: randomUUID(), shiftId, amount: 9, motive: "Movilidad" })).toMatchObject(refused);
  expect(await data(store.ana, { intent: "close", shiftId, countedAmount: 50, expectedCash: 50 })).toMatchObject(refused);
  expect(await visit(store.ana, `/in-store-sale/variants?text=Polo&branch=${store.surco}`, variants)).toMatchObject(refused);
  expect(await store.stock()).toEqual([5, 3, 1]);
  await store.run(async () => expect([await prisma.order.count(), await prisma.registerExpense.count(), await prisma.registerShift.count({ where: { closedAt: null } })]).toEqual([0, 0, 1]));
});

test("the open shift and the stock of a branch return when the feature is switched on again", async () => {
  const store = await createStore();
  const shiftId = await openRegister(store.ana, store.miraflores);
  await switches.setFeature(store.companyId, branchesFeature, false);
  // Off, everyone sells in the main branch: its register is closed and the shift of Miraflores takes no sale.
  expect((await register(store.ana, store.miraflores)).body).toEqual({ status: "closed" });
  expect(await sell(store.ana, store, shiftId)).toMatchObject({ status: 409, body: { error: { code: "REGISTER_CLOSED" } } });
  expect(await store.stock()).toEqual([5, 3, 1]);
  await switches.setFeature(store.companyId, branchesFeature, true);
  expect((await register(store.ana, store.miraflores)).body).toMatchObject({ status: "open", shift: { id: shiftId } });
  expect((await sell(store.ana, store, shiftId)).status).toBe(201);
  expect(await store.stock()).toEqual([5, 2, 1]);
});

test("a sale without a branch from a person with several is refused as invalid input and records nothing", async () => {
  const store = await createStore();
  expect(await api(store.luis, "/api/orders", { branches: false, body: orderOf(store) })).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await api(store.luis, "/api/orders", { body: orderOf(store) })).toMatchObject({ status: 400, body: { code: "BRANCH_REQUIRED" } });
  expect(await api(store.ana, "/api/orders", { body: orderOf(store, store.surco) })).toMatchObject({ status: 409, body: { code: "BRANCH_NOT_ALLOWED" } });
  await store.run(async () => expect(await prisma.order.count()).toBe(0));
  // With only one there is nothing to name.
  const input = orderOf(store);
  expect((await api(store.ana, "/api/orders", { branches: false, body: input })).status).toBe(201);
  await store.run(async () => expect((await prisma.order.findFirstOrThrow({ where: { id: input.id } })).branchId).toBe(store.miraflores));
});

test("an order answered without the header has no place", async () => {
  const store = await createStore();
  const input = orderOf(store, store.surco);
  const created = await api(store.luis, "/api/orders", { body: input });
  const place = { branch: { id: store.surco, name: "Surco" }, warehouse: { name: "Surco" } };
  expect(created).toMatchObject({ status: 201, body: { place } });
  expect((await api(store.luis, `/api/orders/${input.id}/aggregate`)).body).toMatchObject({ place });
  const old = await api(store.luis, `/api/orders/${input.id}/aggregate`, { branches: false });
  expect([old.status, "place" in old.body]).toEqual([200, false]);
  // The list is of the branches asked for.
  expect((await api(store.rosa, `/api/orders/mixed?branchIds=${store.surco}`)).body).toMatchObject({ total: 1, items: [{ id: input.id }] });
  expect((await api(store.rosa, `/api/orders/mixed?branchIds=${store.miraflores}`)).body).toMatchObject({ total: 0 });
});

test("the products added to an order show its warehouse to a seller of another branch", async () => {
  const store = await createStore();
  const input = orderOf(store, store.surco);
  expect((await api(store.luis, "/api/orders", { body: input })).status).toBe(201);
  const catalog = (who: Person, orderId: string) => api(who, `/api/orders/catalog?variantIds=${store.variantId}&orderId=${orderId}`);
  const units = (count: number) => ({ status: 200, body: [{ variants: [{ id: store.variantId, stock: count }] }] });
  // Ana sells only in Miraflores, which has three.
  expect(await catalog(store.ana, input.id)).toMatchObject(units(1));
  const paid = { ...orderOf(store, store.surco), payments: [{ paymentId: randomUUID(), amount: { amount: 59, currency: "PEN" }, method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false }] };
  expect((await api(store.luis, "/api/orders", { body: paid })).status).toBe(201);
  // Once deducted, the order keeps the warehouse its units left, wherever its branch takes them from now.
  await store.run(async () => {
    const from = await prisma.branch.findFirstOrThrow({ where: { id: store.miraflores } });
    await prisma.branch.update({ where: { id: store.surco }, data: { warehouseId: from.warehouseId } });
  });
  expect(await catalog(store.ana, paid.id)).toMatchObject(units(0));
  expect(await catalog(store.ana, input.id)).toMatchObject(units(3));
  const other = await createStore();
  expect(await catalog(other.rosa, input.id)).toMatchObject({ status: 404, body: { code: "ORDER_NOT_FOUND" } });
});
