import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { orderDiscountsHeader } from "@shared/contracts/order-discounts";
import { orderInStoreHeader } from "@shared/contracts/order-in-store";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { products } from "@core/src/features/products/composition";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("In-store API server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
const userIds: string[] = [];
const companyIds: string[] = [];

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  for (const companyId of companyIds) {
    await switches.setFeature(companyId as CompanyId, inStoreSalesFeature, false);
    await withTenantIsolation(companyId, async () => {
      await prisma.taxSubmission.deleteMany(); await prisma.saleDocument.deleteMany();
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.registerExpense.deleteMany(); await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany(); await prisma.companyPaymentMethod.deleteMany();
    });
  }
  await systemPrisma.user.deleteMany({ where: { id: { in: userIds } } });
  await cleanupCompanies();
  await systemPrisma.$disconnect();
});

async function account(company: Company, role: "admin" | "seller" | "warehouse_keeper") {
  const email = `in-store-api-${randomUUID()}@example.test`;
  const headers = { origin, "content-type": "application/json" };
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers, body: JSON.stringify({ name: "Ana", email, password: "test-password-123" }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  userIds.push(userId);
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId: company.id, companyRole: role } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers, body: JSON.stringify({ email, password: "test-password-123" }) });
  return { userId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
type Person = Awaited<ReturnType<typeof account>>;

async function call(person: Person, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, { method, headers: { origin, cookie: person.cookie, "content-type": "application/json", ...extra },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

/** A company with the feature on, «Efectivo», an admin, a seller and a shirt of S/ 94 with its SKU and label. */
async function createStore() {
  const company = await newCompany();
  companyIds.push(company.id);
  expect((await switches.setFeature(company.id as CompanyId, inStoreSalesFeature, true)).success).toBe(true);
  const cash = randomUUID();
  const shirt = randomUUID();
  const label = `label-${randomUUID()}`;
  await withTenantIsolation(company.id, async () => {
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: cash, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } });
    await seedProduct({ name: "Camisa", variants: [{ id: shirt, sku: "CAM-1", salePrice: 94, qrCode: label, stock: 10n }] });
  });
  const admin = await account(company, "admin");
  const seller = await account(company, "seller");
  return { company, cash, shirt, label, admin, seller };
}
type Store = Awaited<ReturnType<typeof createStore>>;

async function openShift(store: Store, person: Person = store.seller) {
  const shiftId = randomUUID();
  const opened = await call(person, "POST", "/api/cash-register/shifts", { shiftId, openingAmount: 50 });
  expect(opened.status).toBe(200);
  return shiftId;
}
const pen = (amount: number) => ({ amount, currency: "PEN" });
const saleOf = (store: Store, shiftId: string, overrides: Record<string, unknown> = {}) => ({
  orderId: randomUUID(), shiftId, sellerId: store.seller.userId, items: [{ variantId: store.shirt, quantity: 1 }], expectedTotal: pen(94),
  payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount: pen(94) }], voucher: { kind: "none" }, ...overrides,
});

test("a sale charged through the api is paid, delivered and in the register", async () => {
  const store = await createStore();
  const shiftId = await openShift(store);
  const options = await call(store.seller, "GET", "/api/in-store-sales/options");
  expect(options.status).toBe(200);
  expect(options.headers.get("cache-control")).toBe("no-store");
  expect(options.body).toMatchObject({ voucherOptions: "all" });
  const catalog = await call(store.seller, "GET", "/api/in-store-sales/catalog?text=Camisa");
  expect(catalog.body.products).toMatchObject([{ name: "Camisa", variants: [{ variantId: store.shirt, unitPrice: pen(94), available: 10 }] }]);
  expect((await call(store.seller, "GET", `/api/in-store-sales/stock?ids=${store.shirt}`)).body).toEqual({ lines: [{ variantId: store.shirt, available: 10 }] });

  const sale = saleOf(store, shiftId);
  const charged = await call(store.seller, "POST", "/api/in-store-sales", sale);
  expect(charged.status).toBe(201);
  expect(charged.body).toEqual({ sale: { orderId: sale.orderId, number: expect.any(Number), total: pen(94) } });
  expect((await call(store.seller, "GET", `/api/in-store-sales/${sale.orderId}`)).body).toEqual(charged.body);
  expect((await call(store.seller, "GET", `/api/in-store-sales/${randomUUID()}`)).body).toMatchObject({ code: "ORDER_NOT_FOUND", error: expect.any(String) });
  await withTenantIsolation(store.company.id, async () => {
    expect(await prisma.order.findFirstOrThrow({ where: { id: sale.orderId } })).toMatchObject({ registerShiftId: shiftId, deliveryStatus: "delivered" });
    expect(await prisma.payment.findMany({ where: { orderId: sale.orderId }, select: { status: true } })).toEqual([{ status: "confirmed" }]);
  });
  const register = await call(store.seller, "GET", "/api/cash-register/register");
  expect(register.body).toMatchObject({ status: "open", summary: { salesCount: 1, soldAmount: pen(94) } });

  // Installed apps get the aggregate they parse today; the mark is only for who asks.
  const headers = { [orderDiscountsHeader]: "1" };
  const installed = await call(store.seller, "GET", `/api/orders/${sale.orderId}/aggregate`, undefined, headers);
  expect(installed.status).toBe(200);
  expect(installed.body).not.toHaveProperty("inStore");
  const marked = await call(store.seller, "GET", `/api/orders/${sale.orderId}/aggregate`, undefined, { ...headers, [orderInStoreHeader]: "1" });
  expect(marked.body).toEqual({ ...installed.body, inStore: true });

  const ticket = await call(store.seller, "GET", `/api/orders/${sale.orderId}/ticket?language=pt`);
  expect(ticket.status).toBe(200);
  expect(ticket.body.fileName).toBe(`ticket-${charged.body.sale.number}.pdf`);
  expect(Buffer.from(ticket.body.pdf, "base64").subarray(0, 5).toString()).toBe("%PDF-");
});

test("charging twice with the same order id records one sale", async () => {
  const store = await createStore();
  const sale = saleOf(store, await openShift(store));
  expect((await call(store.seller, "POST", "/api/in-store-sales", sale)).status).toBe(201);
  expect(await call(store.seller, "POST", "/api/in-store-sales", sale)).toMatchObject({ status: 409, body: { code: "ORDER_ALREADY_EXISTS" } });
  await withTenantIsolation(store.company.id, async () => { expect(await prisma.order.count()).toBe(1); });
});

test("requesting the voucher twice at once numbers one document", async () => {
  const store = await createStore();
  const sale = saleOf(store, await openShift(store));
  expect((await call(store.seller, "POST", "/api/in-store-sales", sale)).status).toBe(201);
  const body = { documentId: randomUUID(), voucher: { kind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" } }, customerName: "" };
  const issue = () => call(store.seller, "POST", `/api/in-store-sales/${sale.orderId}/voucher`, body);
  const both = await Promise.all([issue(), issue()]);
  for (const answer of [...both, await issue()]) expect(answer).toMatchObject({ status: 200, body: { documentId: body.documentId } });
  await withTenantIsolation(store.company.id, async () => {
    expect(await prisma.saleDocument.findMany({ select: { id: true, number: true } })).toEqual([{ id: body.documentId, number: 124n }]);
  });
  const note = { documentId: randomUUID(), voucher: { kind: "sales_note" }, customerName: "" };
  expect(await call(store.seller, "POST", `/api/in-store-sales/${randomUUID()}/voucher`, note)).toMatchObject({ status: 404, body: { code: "ORDER_NOT_FOUND" } });
});

test("a refusal carries its code, its text and its details", async () => {
  const store = await createStore();
  const shiftId = await openShift(store);
  const changed = await call(store.seller, "POST", "/api/in-store-sales", saleOf(store, shiftId, { expectedTotal: pen(90),
    payments: [{ paymentId: randomUUID(), paymentMethodId: store.cash, amount: pen(90) }] }));
  expect(changed).toMatchObject({ status: 409, body: { code: "TOTAL_CHANGED", error: expect.any(String), total: pen(94),
    lines: [{ variantId: store.shirt, quantity: 1, unitPrice: pen(94), subtotal: pen(94) }] } });
  expect(await call(store.seller, "POST", "/api/in-store-sales", {})).toMatchObject({ status: 400, body: { code: "INVALID_SALE" } });
  expect(await call(store.seller, "POST", "/api/cash-register/shifts", { shiftId: randomUUID(), openingAmount: 1 }))
    .toMatchObject({ status: 409, body: { code: "SHIFT_ALREADY_OPEN", error: expect.any(String), openedByName: "Ana", openingAmount: pen(50) } });
  expect(await call(store.seller, "POST", `/api/cash-register/shifts/${shiftId}/close`, { countedAmount: 50, expectedCash: 1 }))
    .toMatchObject({ status: 409, body: { code: "EXPECTED_CASH_CHANGED", expectedCash: pen(50) } });
  const broken = await fetch(`${base}/api/cash-register/shifts`, { method: "POST", headers: { origin, cookie: store.seller.cookie, "content-type": "application/json" }, body: "{" });
  expect(await broken.json()).toMatchObject({ code: "INVALID_INPUT" });
});

test("the scanned code finds a SKU before a label and only within the company", async () => {
  const store = await createStore();
  const other = await createStore();
  const find = (code: string) => call(store.seller, "GET", `/api/in-store-sales/codes?code=${encodeURIComponent(code)}`);
  expect((await find(store.label)).body).toMatchObject({ match: { status: "sellable", variant: { variantId: store.shirt } } });
  expect((await find(" cam-1 ")).body).toMatchObject({ match: { variant: { variantId: store.shirt } } });
  expect((await find(other.label)).body).toEqual({ match: null });
  // A SKU that equals another variant's label wins.
  const trousers = randomUUID();
  await withTenantIsolation(store.company.id, async () => { await seedProduct({ name: "Pantalón", variants: [{ id: trousers, sku: store.label, salePrice: 50, stock: 1n }] }); });
  expect((await find(store.label)).body).toMatchObject({ match: { variant: { variantId: trousers } } });
  expect((await find("")).status).toBe(400);
});

test("the web lookup ignores the QR of a label", async () => {
  const store = await createStore();
  await withTenantIsolation(store.company.id, async () => {
    const warehouses = (await prisma.warehouse.findMany({ select: { id: true } })).map((warehouse) => warehouse.id) as never;
    expect(await products.findVariantByCode(warehouses, store.label)).toEqual({ success: true, data: null });
    expect(await products.findVariantByScannedCode(warehouses, store.label)).toMatchObject({ success: true, data: { status: "sellable" } });
  });
});

test("a seller reads only the shift they just closed and never the list", async () => {
  const store = await createStore();
  const close = async () => {
    const shiftId = await openShift(store);
    const closed = await call(store.seller, "POST", `/api/cash-register/shifts/${shiftId}/close`, { countedAmount: 50, expectedCash: 50 });
    expect(closed.status).toBe(200);
    return shiftId;
  };
  const first = await close();
  expect((await call(store.seller, "GET", `/api/cash-register/shifts/${first}`)).body).toMatchObject({ shift: { id: first, difference: pen(0) } });
  const second = await close();
  expect((await call(store.seller, "GET", `/api/cash-register/shifts/${first}`)).status).toBe(404);
  expect((await call(store.seller, "GET", `/api/cash-register/shifts/${second}`)).status).toBe(200);
  expect((await call(store.admin, "GET", `/api/cash-register/shifts/${first}`)).status).toBe(200);
  expect((await call(store.seller, "GET", "/api/cash-register/shifts")).status).toBe(403);
  expect((await call(store.admin, "GET", "/api/cash-register/shifts")).body).toMatchObject({ page: 1, total: 2 });

  const shiftId = await openShift(store);
  const expenseId = randomUUID();
  expect((await call(store.seller, "POST", `/api/cash-register/shifts/${shiftId}/expenses`, { expenseId, amount: 5, motive: "Bolsas" })).body).toEqual({ expenseId });
  expect((await call(store.seller, "POST", `/api/cash-register/expenses/${expenseId}/void`)).status).toBe(403);
  expect((await call(store.admin, "POST", `/api/cash-register/expenses/${expenseId}/void`)).body).toEqual({ expenseId });
});

/** The fifteen routes of the delivery, with ids that exist nowhere. */
const routes = () => {
  const id = randomUUID();
  return [
    ["GET", "/api/in-store-sales/options"], ["GET", "/api/in-store-sales/catalog"], ["GET", "/api/in-store-sales/codes?code=a"], ["GET", `/api/in-store-sales/stock?ids=${id}`],
    ["POST", "/api/in-store-sales"], ["GET", `/api/in-store-sales/${id}`], ["POST", `/api/in-store-sales/${id}/voucher`],
    ["GET", "/api/cash-register/register"], ["POST", "/api/cash-register/shifts"], ["GET", "/api/cash-register/shifts"], ["GET", `/api/cash-register/shifts/${id}`],
    ["POST", `/api/cash-register/shifts/${id}/expenses`], ["POST", `/api/cash-register/shifts/${id}/close`], ["POST", `/api/cash-register/expenses/${id}/void`],
    ["GET", `/api/orders/${id}/ticket`],
  ] as const;
};

test("without the feature every route refuses except the ticket", async () => {
  const store = await createStore();
  const sale = saleOf(store, await openShift(store));
  expect((await call(store.seller, "POST", "/api/in-store-sales", sale)).status).toBe(201);
  const keeper = await account(store.company, "warehouse_keeper");
  for (const [method, path] of routes()) expect([path, (await call(keeper, method, path)).status]).toEqual([path, 403]);
  await switches.setFeature(store.company.id as CompanyId, inStoreSalesFeature, false);
  for (const [method, path] of routes().filter(([, path]) => !path.endsWith("/ticket")))
    expect([path, (await call(store.admin, method, path)).body.code]).toEqual([path, "FEATURE_OFF"]);
  expect((await call(store.seller, "GET", `/api/orders/${sale.orderId}/ticket`)).status).toBe(200);
});

test("the ticket of an order that is not an in-store sale is not found", async () => {
  const store = await createStore();
  const orderId = await newOrder(store.company);
  expect(await call(store.seller, "GET", `/api/orders/${orderId}/ticket`)).toMatchObject({ status: 404, body: { code: "ORDER_NOT_FOUND" } });
});
