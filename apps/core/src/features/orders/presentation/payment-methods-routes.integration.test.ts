import { randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { orderAggregateSchema, orderPaymentMethodsResponseSchema } from "@shared/contracts/orders";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Payment methods test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const cleanups: (() => Promise<void>)[] = [];

const call = (path: string, cookie: string, input?: unknown, method?: string) => fetch(`${base}${path}`, { method: method ?? (input === undefined ? "GET" : "POST"),
  headers: { origin, cookie, ...(input === undefined ? {} : { "content-type": "application/json" }) }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });

/** A signed-in seller with a product of S/ 100. */
async function createSeller() {
  const companyId = randomUUID();
  const email = `payment-methods-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "Payment methods", country: "PE" } }); });
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Payment methods test session missing");
  const variantId = await withTenantIsolation(companyId, async () => (await seedProduct({ name: "Camisa", variants: [{ attributes: { Talla: "M" }, salePrice: 100, stock: 50 }] })).variantIds[0]!);
  cleanups.push(async () => {
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await prisma.companyPaymentMethod.deleteMany(); await prisma.image.deleteMany();
      await deleteSeededProducts(); await systemPrisma.user.delete({ where: { id: userId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  });
  return { companyId, cookie, variantId };
}
type Seller = Awaited<ReturnType<typeof createSeller>>;

type MethodRow = { kind: "bank_transfer" | "cash"; name: string; position: number; details?: object; deletedAt?: Date };
async function addMethod(owner: Seller, row: MethodRow) {
  const id = randomUUID();
  const now = new Date();
  await withTenantIsolation(owner.companyId, async () => {
    await prisma.companyPaymentMethod.create({ data: { id, kind: row.kind, name: row.name, nameKey: `${row.name.toLowerCase().replace(/\s/g, "")}-${id}`, visibleToBuyers: false, position: row.position,
      details: row.details ?? {}, createdAt: now, updatedAt: now, ...(row.deletedAt ? { deletedAt: row.deletedAt } : {}) } });
  });
  return id;
}
const interbank = { kind: "bank_transfer" as const, name: "Interbank", position: 0, details: { bank: "Interbank", holder: "Ana Ruiz", accountNumber: "0012345", cci: null } };
const cash = { kind: "cash" as const, name: "Efectivo", position: 1 };

async function pendingOrder(owner: Seller) {
  const orderId = randomUUID();
  expect((await call("/api/orders/pending", owner.cookie, { id: orderId, items: [{ variantId: owner.variantId, quantity: 1 }] })).status).toBe(201);
  return orderId;
}
const pay = (owner: Seller, orderId: string, body: object) => call(`/api/orders/${orderId}/payments`, owner.cookie, { paymentId: randomUUID(), amount: { amount: 80, currency: "PEN" }, deductStockIfPartial: false, ...body });
const names = async (owner: Seller, orderId: string) => orderPaymentMethodsResponseSchema.parse(await (await call(`/api/orders/${orderId}/payment-methods`, owner.cookie)).json());

afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

test("reads GET /api/orders/:id/payment-methods with names copied at confirmation after a rename and a delete", async () => {
  const owner = await createSeller();
  const methodId = await addMethod(owner, interbank);
  const orderId = await pendingOrder(owner);
  const paymentId = randomUUID();
  const paid = await pay(owner, orderId, { paymentId, paymentMethodId: methodId });
  expect(paid.status).toBe(200);
  expect(await names(owner, orderId)).toEqual({ payments: [{ paymentId, kind: "bank_transfer", paymentMethod: { id: methodId, name: "Interbank" } }] });
  await withTenantIsolation(owner.companyId, async () => { await prisma.companyPaymentMethod.update({ where: { id: methodId }, data: { name: "Interbank soles", deletedAt: new Date() } }); });
  expect(await names(owner, orderId)).toEqual({ payments: [{ paymentId, kind: "bank_transfer", paymentMethod: { id: methodId, name: "Interbank" } }] });
  expect((await call(`/api/orders/${randomUUID()}/payment-methods`, owner.cookie)).status).toBe(404);
  expect((await call(`/api/orders/not-an-id/payment-methods`, owner.cookie)).status).toBe(400);
});

test("refuses through the route a payment that references another company's method as not found", async () => {
  const owner = await createSeller();
  const other = await createSeller();
  const foreign = await addMethod(other, interbank);
  const orderId = await pendingOrder(owner);
  const refused = await pay(owner, orderId, { paymentMethodId: foreign });
  expect(refused.status).toBe(422);
  expect(await refused.json()).toMatchObject({ code: "PAYMENT_METHOD_NOT_FOUND" });
  const unknown = await pay(owner, orderId, { paymentMethodId: randomUUID() });
  expect(unknown.status).toBe(422);
  expect(await withTenantIsolation(owner.companyId, async () => await prisma.payment.count())).toBe(0);
});

test("accepts a queued sale whose payment method was deleted after it was queued", async () => {
  const owner = await createSeller();
  const methodId = await addMethod(owner, { ...interbank, deletedAt: new Date() });
  const orderId = randomUUID();
  const paymentId = randomUUID();
  const created = await call("/api/orders", owner.cookie, { id: orderId, items: [{ variantId: owner.variantId, quantity: 1 }],
    payments: [{ paymentId, amount: { amount: 100, currency: "PEN" }, paymentMethodId: methodId, deductStockIfPartial: false }] });
  expect(created.status).toBe(201);
  expect(await names(owner, orderId)).toEqual({ payments: [{ paymentId, kind: "bank_transfer", paymentMethod: { id: methodId, name: "Interbank" } }] });
});

test("creates a sale with payments in the catalog shape from an installed app", async () => {
  const owner = await createSeller();
  const orderId = randomUUID();
  const paymentId = randomUUID();
  const created = await call("/api/orders", owner.cookie, { id: orderId, items: [{ variantId: owner.variantId, quantity: 1 }],
    payments: [{ paymentId, amount: { amount: 100, currency: "PEN" }, method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false }] });
  expect(created.status).toBe(201);
  expect(await names(owner, orderId)).toEqual({ payments: [{ paymentId, kind: "digital_wallet", paymentMethod: null }] });
  const refused = await call("/api/orders", owner.cookie, { id: randomUUID(), items: [{ variantId: owner.variantId, quantity: 1 }],
    payments: [{ paymentId: randomUUID(), amount: { amount: 100, currency: "PEN" }, paymentMethodId: randomUUID(), deductStockIfPartial: false }] });
  expect(refused.status).toBe(422);
  expect(await withTenantIsolation(owner.companyId, async () => await prisma.order.count())).toBe(1);
});

test("parses every order JSON with the shared aggregate schema when it has cash and listed payments", async () => {
  const owner = await createSeller();
  const bank = await addMethod(owner, interbank);
  const money = await addMethod(owner, cash);
  const orderId = await pendingOrder(owner);
  expect((await pay(owner, orderId, { paymentMethodId: money, amount: { amount: 30, currency: "PEN" } })).status).toBe(200);
  const second = await pay(owner, orderId, { paymentMethodId: bank, amount: { amount: 70, currency: "PEN" } });
  expect(second.status).toBe(200);
  const response = await call(`/api/orders/${orderId}/aggregate`, owner.cookie);
  const text = JSON.stringify(await response.json());
  const parsed = orderAggregateSchema.parse(JSON.parse(text));
  expect(parsed.payments.map((payment) => payment.status === "confirmed" ? [payment.method, payment.walletProvider ?? null] : null)).toEqual(expect.arrayContaining([["digital_wallet", null], ["bank_transfer", null]]));
  for (const copied of ["Efectivo", "Interbank", "0012345", "Ana Ruiz", "paymentMethod"]) expect(text).not.toContain(copied);
  expect(await names(owner, orderId)).toMatchObject({ payments: expect.arrayContaining([expect.objectContaining({ kind: "cash", paymentMethod: { id: money, name: "Efectivo" } })]) });
});

test("logs the kind and whether a method was attached on a confirmed payment, and the refusal of an unknown method, with ids only", async () => {
  const info = vi.spyOn(log, "info");
  const warn = vi.spyOn(log, "warn");
  const owner = await createSeller();
  const methodId = await addMethod(owner, interbank);
  const orderId = await pendingOrder(owner);
  const paymentId = randomUUID();
  expect((await pay(owner, orderId, { paymentId, paymentMethodId: methodId, amount: { amount: 40, currency: "PEN" } })).status).toBe(200);
  expect((await pay(owner, orderId, { paymentMethodId: randomUUID() })).status).toBe(422);
  const confirmed = info.mock.calls.map(([fields]) => fields as Record<string, unknown>).find((fields) => fields.event === "payment_confirmed" && fields.paymentId === paymentId);
  expect(confirmed).toMatchObject({ paymentKind: "bank_transfer", hasPaymentMethod: true });
  const refused = warn.mock.calls.map(([fields]) => fields as Record<string, unknown>).find((fields) => fields.event === "payment_method_not_found");
  expect(refused).toMatchObject({ companyId: owner.companyId, orderId, source: "manual" });
  expect(Object.keys(refused ?? {}).sort()).toEqual(["companyId", "event", "orderId", "paymentId", "paymentMethodId", "source"]);
  expect(JSON.stringify([...info.mock.calls, ...warn.mock.calls])).not.toContain("Interbank");
});
