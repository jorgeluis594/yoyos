import { randomUUID } from "node:crypto";
import { RouterContextProvider, type ActionFunctionArgs, type LoaderFunctionArgs, type MiddlewareFunction } from "react-router";
import { afterAll, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { app } from "@core/src/app";
import { middleware } from "@core/app/private-access";
import { loader as saleLoader } from "@core/app/routes/in-store-sale";
import { action as charge } from "@core/app/routes/in-store-sale-charge";
import { loader as status } from "@core/app/routes/in-store-sale-status";
import { loader as variants } from "@core/app/routes/in-store-sale-variants";
import { loader as registerLoader } from "@core/app/routes/cash-register";
import { loader as registerData, action as registerAction } from "@core/app/routes/cash-register-data";
import { loader as shiftsLoader } from "@core/app/routes/cash-register-shifts";
import { loader as shiftLoader } from "@core/app/routes/cash-register-shift";
import { loader as ticketLoader } from "@core/app/routes/order-ticket";
import { action as orderAction } from "@core/app/routes/order-detail";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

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

type Person = Readonly<{ userId: string; cookie: string }>;

async function person(companyId: CompanyId, name: string, companyRole: "admin" | "seller"): Promise<Person> {
  const email = `in-store-access-${randomUUID()}@example.test`;
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name, email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  userIds.push(userId);
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  return { userId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

const switchFeature = (companyId: CompanyId, on: boolean) =>
  createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, inStoreSalesFeature, on);

/** A store with Rosa, the administrator, Ana and Luis, sellers, «Efectivo», and a polo of S/ 59 with 5 units. */
async function createStore({ on }: Readonly<{ on: boolean }>) {
  const companyId = randomUUID() as CompanyId;
  companyIds.push(companyId);
  const cash = randomUUID();
  const variantId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    await seedProduct({ name: "Polo", variants: [{ id: variantId, sku: "Polo-M", salePrice: 59, stock: 5 }] });
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: cash, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } });
  });
  if (on) await switchFeature(companyId, true);
  const rosa = await person(companyId, "Rosa", "admin");
  const ana = await person(companyId, "Ana", "seller");
  const luis = await person(companyId, "Luis", "seller");
  return { companyId, cash, variantId, rosa, ana, luis };
}
type Store = Awaited<ReturnType<typeof createStore>>;

type Route = (args: LoaderFunctionArgs & ActionFunctionArgs) => unknown;
type Sent = Readonly<{ method?: string; body?: string | URLSearchParams; params?: Record<string, string> }>;

/** The route behind the real session guard, as the server runs it; what a page guard throws is the answer. */
async function visit(who: Person, path: string, route: Route, { params = {}, ...init }: Sent = {}): Promise<unknown> {
  const request = new Request(`http://localhost/es-PE${path}`, { ...init, headers: { cookie: who.cookie, origin,
    ...typeof init.body === "string" ? { "content-type": "application/json" } : {} } });
  const context = new RouterContextProvider();
  const args = { request, context, params } as unknown as LoaderFunctionArgs & ActionFunctionArgs;
  try {
    const guard = middleware[0] as MiddlewareFunction<unknown>;
    return await guard(args, async () => await route(args));
  } catch (thrown) { return thrown; }
}

async function answered(found: Promise<unknown>) {
  const response = await found as Response;
  return { status: response.status, body: await response.json() };
}
const refused = (reason: "feature_off" | "section_forbidden") => ({ data: { reason }, init: { status: 403 } });

const data = (who: Person, body: object) => answered(visit(who, "/cash-register/data", registerAction, { method: "POST", body: JSON.stringify(body) }));
async function openRegister(who: Person) {
  const shiftId = randomUUID();
  expect((await data(who, { intent: "open", shiftId, openingAmount: 50 })).status).toBe(200);
  return shiftId;
}
const saleOf = (store: Store, shiftId: string, sellerId = store.ana.userId) => ({
  orderId: randomUUID(), shiftId, sellerId, items: [{ variantId: store.variantId, quantity: 1 }], expectedTotal: { amount: 59, currency: "PEN" },
  payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount: { amount: 59, currency: "PEN" } }], voucher: { kind: "none" },
});
const sell = (who: Person, sale: object) => answered(visit(who, "/in-store-sale/charge", charge, { method: "POST", body: JSON.stringify(sale) }));

afterAll(async () => {
  for (const companyId of companyIds) await switchFeature(companyId, false);
  for (const companyId of companyIds) await withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await deleteSeededProducts(); await prisma.order.deleteMany();
    await prisma.registerExpense.deleteMany(); await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany();
    await prisma.companyPaymentMethod.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { id: { in: userIds } } });
  for (const companyId of companyIds) await withTenantIsolation(companyId, async () => {
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

test("with the feature off nobody sells in store or uses the register", async () => {
  const store = await createStore({ on: false });
  for (const who of [store.rosa, store.ana]) {
    expect(await visit(who, "/in-store-sale", saleLoader)).toMatchObject(refused("feature_off"));
    expect(await visit(who, "/cash-register", registerLoader)).toMatchObject(refused("feature_off"));
    const resources = [
      visit(who, "/cash-register/data", registerData),
      visit(who, "/cash-register/data", registerAction, { method: "POST", body: JSON.stringify({ intent: "open", shiftId: randomUUID(), openingAmount: 50 }) }),
      visit(who, "/in-store-sale/charge", charge, { method: "POST", body: JSON.stringify(saleOf(store, randomUUID())) }),
      visit(who, "/in-store-sale/variants?text=Polo", variants),
      visit(who, `/in-store-sale/sales/${randomUUID()}`, status, { params: { orderId: randomUUID() } }),
      ...[{ intent: "expense", expenseId: randomUUID(), shiftId: randomUUID(), amount: 9, motive: "Movilidad" }, { intent: "close", shiftId: randomUUID(), countedAmount: 50, expectedCash: 50 }]
        .map((body) => visit(who, "/cash-register/data", registerAction, { method: "POST", body: JSON.stringify(body) })),
    ];
    for (const resource of resources) expect(await answered(resource)).toMatchObject({ status: 403, body: { code: "FEATURE_OFF" } });
  }
  // What only the administrator does: a seller would be refused for the role before the feature.
  expect(await visit(store.rosa, "/cash-register/shifts", shiftsLoader)).toMatchObject(refused("feature_off"));
  const shiftId = randomUUID();
  expect(await visit(store.rosa, `/cash-register/shifts/${shiftId}`, shiftLoader, { params: { shiftId } })).toMatchObject(refused("feature_off"));
  expect(await data(store.rosa, { intent: "void_expense", expenseId: randomUUID() })).toMatchObject({ status: 403, body: { code: "FEATURE_OFF" } });
  await withTenantIsolation(store.companyId, async () => expect([await prisma.order.count(), await prisma.registerShift.count()]).toEqual([0, 0]));
});

test("a seller opens, sells, records an expense and closes", async () => {
  const store = await createStore({ on: true });
  const shiftId = await openRegister(store.ana);
  expect((await sell(store.ana, saleOf(store, shiftId))).status).toBe(201);
  expect((await data(store.ana, { intent: "expense", expenseId: randomUUID(), shiftId, amount: 9, motive: "Movilidad" })).status).toBe(200);
  const open = await answered(visit(store.ana, "/cash-register/data", registerData));
  expect(open.body).toMatchObject({ status: "open", summary: { cash: { expected: { amount: 100 } } } });
  const closed = await data(store.ana, { intent: "close", shiftId, countedAmount: 100, expectedCash: 100 });
  expect(closed).toMatchObject({ status: 200, body: { shift: { closedByName: "Ana" } } });
});

test("a seller cannot void an expense or read earlier shifts", async () => {
  const store = await createStore({ on: true });
  const shiftId = await openRegister(store.ana);
  const expenseId = randomUUID();
  expect((await data(store.ana, { intent: "expense", expenseId, shiftId, amount: 9, motive: "Movilidad" })).status).toBe(200);
  expect(await data(store.ana, { intent: "void_expense", expenseId })).toMatchObject({ status: 403, body: { code: "PERMISSION_DENIED" } });
  expect(await visit(store.ana, "/cash-register/shifts", shiftsLoader)).toMatchObject(refused("section_forbidden"));
  expect(await visit(store.ana, `/cash-register/shifts/${shiftId}`, shiftLoader, { params: { shiftId } })).toMatchObject(refused("section_forbidden"));
  expect(await visit(store.ana, "/cash-register", registerLoader)).toMatchObject({ canVoidExpenses: false, mayReviewShifts: false });
  expect((await data(store.rosa, { intent: "void_expense", expenseId })).status).toBe(200);
});

test("a seller reads the shift they just closed", async () => {
  const store = await createStore({ on: true });
  const shiftId = await openRegister(store.ana);
  expect((await data(store.ana, { intent: "close", shiftId, countedAmount: 50, expectedCash: 50 })).status).toBe(200);
  expect(await answered(visit(store.ana, `/cash-register/data?shiftId=${shiftId}`, registerData))).toMatchObject({ status: 200, body: { shift: { closedByName: "Ana" } } });
});

test("a deactivated person cannot be the seller", async () => {
  const store = await createStore({ on: true });
  const shiftId = await openRegister(store.ana);
  await systemPrisma.user.update({ where: { id: store.luis.userId }, data: { companyAccessActive: false } });
  const page = await visit(store.ana, "/in-store-sale", saleLoader) as { people: { name: string }[] };
  expect(page.people.map((item) => item.name).sort()).toEqual(["Ana", "Rosa"]);
  expect(await sell(store.ana, saleOf(store, shiftId, store.luis.userId))).toMatchObject({ status: 422, body: { error: { code: "SELLER_NOT_ACTIVE" } } });
  await withTenantIsolation(store.companyId, async () => expect(await prisma.order.count()).toBe(0));
});

test("a card is added only with the feature on", async () => {
  const store = await createStore({ on: false });
  const add = () => fetch(`${base}/api/company/payment-methods`, { method: "POST", headers: { ...json, cookie: store.rosa.cookie },
    body: JSON.stringify({ id: randomUUID(), kind: "card", name: "Tarjeta" }) });
  const kinds = async (query = "") => {
    const listed = await fetch(`${base}/api/company/payment-methods${query}`, { headers: { cookie: store.rosa.cookie, origin } });
    return ((await listed.json()).methods as { kind: string }[]).map((method) => method.kind);
  };
  const off = await add();
  expect([off.status, (await off.json()).code]).toEqual([403, "FEATURE_OFF"]);
  await switchFeature(store.companyId, true);
  expect((await add()).status).toBe(201);
  expect(await kinds("?include=card")).toEqual(["cash", "card"]);
  expect(await kinds()).toEqual(["cash"]);
});

test("a card payment can be recorded in any order on the web", async () => {
  // The card stays usable after the feature is switched off.
  const store = await createStore({ on: false });
  const card = randomUUID();
  await withTenantIsolation(store.companyId, async () => {
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: card, kind: "card", name: "Tarjeta", nameKey: "tarjeta", visibleToBuyers: false, position: 1, details: {}, createdAt: at, updatedAt: at } });
  });
  const orderId = randomUUID();
  const created = await fetch(`${base}/api/orders`, { method: "POST", headers: { ...json, cookie: store.ana.cookie },
    body: JSON.stringify({ id: orderId, items: [{ variantId: store.variantId, quantity: 1 }] }) });
  expect(created.status).toBe(201);
  const form = new URLSearchParams({ operation: "confirm", paymentId: randomUUID(), source: "manual", amount: "59", currency: "PEN", paymentMethodId: card });
  expect(await visit(store.ana, `/orders/${orderId}`, orderAction, { method: "POST", body: form, params: { orderId } })).toMatchObject({ success: true, recorded: true });
  await withTenantIsolation(store.companyId, async () => expect((await prisma.payment.findFirstOrThrow({ where: { orderId } })).method).toBe("card"));
});

test("the ticket is printed with the feature off", async () => {
  const store = await createStore({ on: true });
  const sale = saleOf(store, await openRegister(store.ana));
  expect((await sell(store.ana, sale)).status).toBe(201);
  await switchFeature(store.companyId, false);
  const ticket = await visit(store.ana, `/orders/${sale.orderId}/ticket`, ticketLoader, { params: { orderId: sale.orderId } }) as Response;
  expect([ticket.status, ticket.headers.get("Content-Type")]).toEqual([200, "application/pdf"]);
});
