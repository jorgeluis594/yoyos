import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";
import { parseAsClient } from "@core/src/features/orders/presentation/main-order-schema.fixture";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { orderAggregateSchema } from "@shared/contracts/orders";
import { walletCandidatesResponseSchema } from "@shared/contracts/wallet-payments";
import { app } from "@core/src/app";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { orders, matchReceivedWalletPaymentHandler, matchReportedPaymentHandler } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PaymentId, UserId } from "@core/src/features/orders/domain/order";
import type { ImageId } from "@core/src/features/orders/domain/payment";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Wallet match server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const jsonHeaders = { origin, "content-type": "application/json" };

type Seller = Awaited<ReturnType<typeof createSeller>>;
const fixtures: { cleanup: () => Promise<void> }[] = [];

async function createSeller(unitPrice = 25) {
  const companyId = randomUUID();
  const variantId = randomUUID();
  const email = `wallet-match-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => await createTestCompany({ data: { id: companyId, name: "Wallet match", country: "PE" } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Wallet match test session missing");
  await withTenantIsolation(companyId, async () => {
    await seedProduct({ name: "Camisa", variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: unitPrice, qrCode: variantId, stock: 20n }] });
  });
  const result = { companyId: companyId as CompanyId, userId: userId as UserId, cookie, variantId, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.$executeRaw`DELETE FROM "WalletPaymentEvent"`;
      await prisma.orderDocumentRequest.deleteMany();
      await prisma.payment.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.companyPaymentMethod.deleteMany();
      await prisma.image.deleteMany();
      await deleteSeededProducts();
      await systemPrisma.user.delete({ where: { id: userId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
  fixtures.push(result);
  return result;
}

const call = (path: string, cookie: string, input?: unknown, method?: string) => fetch(`${base}${path}`, { method: method ?? (input === undefined ? "GET" : "POST"),
  headers: { origin, cookie, ...(input === undefined ? {} : { "content-type": "application/json" }) }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
const inTenant = <T>(company: string, work: () => PromiseLike<T>): Promise<T> => withTenantIsolation(company, async () => await work());
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the worker would run: events published after the commit wait here until `pump` hands them to the matching handlers. */
const queue: { name: string; payload: { companyId: string } }[] = [];
const context = { signal: new AbortController().signal, attempt: 1 };
const metadata = { eventId: "test", occurredAt: new Date().toISOString() };
async function pump() {
  for (let event = queue.shift(); event; event = queue.shift()) {
    const handled = event.name === "payment_reported" ? await matchReportedPaymentHandler(event.payload as never, metadata, context)
      : event.name === "wallet_payment_received" ? await matchReceivedWalletPaymentHandler(event.payload as never, metadata, context) : ok(undefined);
    expect(handled.success).toBe(true);
  }
}
beforeEach(() => {
  queue.length = 0;
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => { queue.push({ name, payload } as never); return ok(undefined); });
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  for (const entry of fixtures.reverse()) await entry.cleanup();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

/** A catalog-style order with a buyer report, as the buyer's checkout leaves it. */
async function reportedOrder(owner: Seller, options: { report?: boolean; buyerName?: string } = {}) {
  const orderId = randomUUID() as OrderId;
  const paymentId = randomUUID() as PaymentId;
  const imageId = randomUUID() as ImageId;
  expect((await call("/api/orders/pending", owner.cookie, { id: orderId, items: [{ variantId: owner.variantId, quantity: 1 }] })).status).toBe(201);
  await inTenant(owner.companyId, async () => {
    await prisma.order.update({ where: { id: orderId }, data: { checkoutEnabledAt: new Date(), checkoutConfirmedAt: new Date(), buyer: { create: { name: options.buyerName ?? "Lucía Quispe", phone: "+51987654321" } } } });
    await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } });
  });
  const report = () => inTenant(owner.companyId, async () => {
    const reported = await orders.reportPayment({ paymentId, receiptImageId: imageId }, { kind: "buyer", companyId: owner.companyId, orderId });
    expect(reported.success).toBe(true);
  });
  if (options.report !== false) await report();
  return { orderId, paymentId, report };
}

async function readPayment(owner: Seller, overrides: Record<string, unknown> = {}) {
  await sleep(15);
  const body = { id: randomUUID(), provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe Mamani", code: "482", occurredAt: new Date().toISOString(), ...overrides };
  const response = await call("/api/wallet-payments", owner.cookie, body);
  expect([200, 201]).toContain(response.status);
  return body.id as string;
}

const aggregate = async (owner: Seller, orderId: string) => orderAggregateSchema.parse(await (await call(`/api/orders/${orderId}/aggregate`, owner.cookie)).json());
const stored = (owner: Seller, id: string) => inTenant(owner.companyId, () => prisma.$queryRaw<{ amount: string | null; sender: Buffer | null; code: string | null; consumedAt: Date | null }[]>`
  SELECT "amount"::text AS amount, "senderName" AS sender, "code", "consumedAt" FROM "WalletPaymentEvent" WHERE "id" = ${id}::uuid`);
const candidates = async (owner: Seller, orderId: string, paymentId: string) => {
  const response = await call(`/api/orders/${orderId}/payments/${paymentId}/wallet-candidates`, owner.cookie);
  expect(response.status).toBe(200);
  return walletCandidatesResponseSchema.parse(await response.json()).candidates;
};
const approve = (owner: Seller, orderId: OrderId, paymentId: PaymentId) => inTenant(owner.companyId, () => orders.registerPayment({ orderId, paymentId, source: "buyer_report",
  amount: { amount: 25, currency: "PEN" }, choice: { kind: "catalog", method: "bank_transfer" }, deductStockIfPartial: false }, { companyId: owner.companyId, userId: owner.userId }));
const confirmedCount = (owner: Seller) => inTenant(owner.companyId, () => prisma.payment.count({ where: { status: "confirmed" } }));

test("a report followed by its read payment ends confirmed with the system actor and stock deducted", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner);
  await pump();
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject({ status: "reported" });
  const id = await readPayment(owner);
  await pump();
  const confirmed = await aggregate(owner, order.orderId);
  expect(confirmed).toMatchObject({ paymentStatus: "paid", stockDeducted: true });
  expect(confirmed.payments[0]).toMatchObject({ status: "confirmed", method: "digital_wallet", walletProvider: "yape", amount: { amount: 25 },
    data: { confirmedBy: { kind: "system" }, walletPayment: { id, code: "482" }, evidence: { kind: "buyer_report" } } });
});

test("a read payment followed by its report ends confirmed automatically", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner, { report: false });
  await readPayment(owner);
  await pump();
  await order.report();
  await pump();
  expect(await aggregate(owner, order.orderId)).toMatchObject({ paymentStatus: "paid", payments: [{ status: "confirmed", data: { confirmedBy: { kind: "system" } } }] });
});

test("a manual approval racing the automatic confirmation records exactly one confirmed payment", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner);
  await readPayment(owner);
  const [, approved] = await Promise.all([pump(), approve(owner, order.orderId, order.paymentId)]);
  expect(approved.success || (!approved.success && approved.error.code === "PAYMENT_CONFLICT")).toBe(true);
  expect(await confirmedCount(owner)).toBe(1);
});

test("two picks of the same read payment on two reports confirm only one", async () => {
  const owner = await createSeller();
  const [first, second] = [await reportedOrder(owner), await reportedOrder(owner)];
  const id = await readPayment(owner);
  await pump();
  const picks = await Promise.all([first, second].map((order) => call(`/api/orders/${order.orderId}/payments/${order.paymentId}/wallet-match`, owner.cookie, { walletPaymentId: id })));
  expect(picks.map((response) => response.status).sort()).toEqual([200, 409]);
  expect(await confirmedCount(owner)).toBe(1);
});

test("a read payment of company A never confirms an order of company B", async () => {
  const [a, b] = [await createSeller(), await createSeller()];
  const order = await reportedOrder(b);
  const id = await readPayment(a);
  await pump();
  expect((await aggregate(b, order.orderId)).payments[0]).toMatchObject({ status: "reported" });
  expect(await candidates(b, order.orderId, order.paymentId)).toEqual([]);
  expect((await stored(a, id))[0].consumedAt).toBeNull();
});

test("rejecting one of two reports that share a candidate leaves the other with its hint and unconfirmed", async () => {
  const owner = await createSeller();
  const [first, second] = [await reportedOrder(owner), await reportedOrder(owner)];
  const id = await readPayment(owner);
  await pump();
  expect((await call(`/api/orders/${second.orderId}/payments/${second.paymentId}/reject`, owner.cookie, { reason: null })).status).toBe(200);
  await pump();
  expect((await aggregate(owner, first.orderId)).payments[0]).toMatchObject({ status: "reported" });
  expect((await candidates(owner, first.orderId, first.paymentId)).map((candidate) => candidate.id)).toEqual([id]);
});

test("approving a report by hand leaves its candidate read payment available", async () => {
  const owner = await createSeller();
  // Another report of the same amount keeps the read payment ambiguous, so only the hand approval acts.
  const [order] = [await reportedOrder(owner), await reportedOrder(owner)];
  const id = await readPayment(owner);
  await pump();
  const approved = await approve(owner, order.orderId, order.paymentId);
  expect(approved, JSON.stringify(approved)).toMatchObject({ success: true });
  expect((await stored(owner, id))[0]).toMatchObject({ consumedAt: null, amount: "25.00" });
});

test("a read payment arriving after the earlier candidates of a report were used confirms it automatically", async () => {
  const owner = await createSeller();
  const [first, second] = [await reportedOrder(owner), await reportedOrder(owner)];
  const early = await readPayment(owner);
  await pump();
  expect((await call(`/api/orders/${first.orderId}/payments/${first.paymentId}/wallet-match`, owner.cookie, { walletPaymentId: early })).status).toBe(200);
  expect(await candidates(owner, second.orderId, second.paymentId)).toEqual([]);
  const late = await readPayment(owner, { code: "777" });
  await pump();
  expect((await aggregate(owner, second.orderId)).payments[0]).toMatchObject({ status: "confirmed", data: { confirmedBy: { kind: "system" }, walletPayment: { id: late, code: "777" } } });
});

test("a read payment arriving while an earlier candidate of the report is still available confirms nothing", async () => {
  const owner = await createSeller();
  const [first, second] = [await reportedOrder(owner), await reportedOrder(owner)];
  await readPayment(owner);
  await pump();
  await readPayment(owner, { code: "999" });
  await pump();
  for (const order of [first, second]) {
    expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject({ status: "reported" });
    expect(await candidates(owner, order.orderId, order.paymentId)).toHaveLength(2);
  }
});

test("voiding an automatic confirmation restores the balance and keeps stock deducted", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner);
  await readPayment(owner);
  await pump();
  expect((await call(`/api/orders/${order.orderId}/payments/${order.paymentId}/void`, owner.cookie, {}, "POST")).status).toBe(200);
  const voided = await aggregate(owner, order.orderId);
  expect(voided).toMatchObject({ paymentStatus: "pending", balanceDue: { amount: 25 }, stockDeducted: true,
    payments: [{ status: "voided", data: { confirmedBy: { kind: "system" } } }] });
});

test("the read payment row of a confirmed report keeps no amount, sender or code", async () => {
  const owner = await createSeller();
  await reportedOrder(owner);
  const id = await readPayment(owner);
  await pump();
  const [row] = await stored(owner, id);
  expect(row.consumedAt).not.toBeNull();
  expect([row.amount, row.sender, row.code]).toEqual([null, null, null]);
});

test("lists candidates of an ambiguous report and confirms one with Es este pago", async () => {
  const owner = await createSeller();
  const [first, second] = [await reportedOrder(owner), await reportedOrder(owner)];
  const id = await readPayment(owner);
  await pump();
  expect((await aggregate(owner, first.orderId)).payments[0]).toMatchObject({ status: "reported" });
  expect(await candidates(owner, first.orderId, first.paymentId)).toEqual([expect.objectContaining({ id, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe Mamani", code: "482" })]);
  const picked = await call(`/api/orders/${first.orderId}/payments/${first.paymentId}/wallet-match`, owner.cookie, { walletPaymentId: id });
  expect(picked.status).toBe(200);
  const { order } = await picked.json();
  parseAsClient(order, false);
  // The repeated pick answers the same order, now to a client that reads who delivered and shipped.
  const repeated = await fetch(`${base}/api/orders/${first.orderId}/payments/${first.paymentId}/wallet-match`, { method: "POST",
    headers: { ...jsonHeaders, cookie: owner.cookie, [orderFulfillmentAuthorsHeader]: "1" }, body: JSON.stringify({ walletPaymentId: id }) });
  expect(repeated.status).toBe(200);
  parseAsClient((await repeated.json()).order, true);
  expect(order).toMatchObject({ paymentStatus: "paid", stockDeducted: true,
    payments: [{ status: "confirmed", data: { confirmedBy: { kind: "seller", userId: owner.userId }, walletPayment: { id, code: "482" } } }] });
  expect(await candidates(owner, second.orderId, second.paymentId)).toEqual([]);
  await pump();
  expect((await aggregate(owner, second.orderId)).payments[0]).toMatchObject({ status: "reported" });
});

test("answers 409 wallet payment unavailable for a candidate used from another tab", async () => {
  const owner = await createSeller();
  const [first, second] = [await reportedOrder(owner), await reportedOrder(owner)];
  const id = await readPayment(owner);
  await pump();
  expect((await call(`/api/orders/${first.orderId}/payments/${first.paymentId}/wallet-match`, owner.cookie, { walletPaymentId: id })).status).toBe(200);
  const stale = await call(`/api/orders/${second.orderId}/payments/${second.paymentId}/wallet-match`, owner.cookie, { walletPaymentId: id });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "WALLET_PAYMENT_UNAVAILABLE" });
  expect((await aggregate(owner, second.orderId)).payments[0]).toMatchObject({ status: "reported" });
});

test("logs of a whole run contain no buyer name, sender name or amount", async () => {
  const owner = await createSeller(31.7);
  const logged = [vi.spyOn(log, "info"), vi.spyOn(log, "warn"), vi.spyOn(log, "error"), vi.spyOn(log, "debug")];
  const order = await reportedOrder(owner, { buyerName: "Zoila Marquina" });
  await readPayment(owner, { senderName: "Zoila Marquina", amount: { amount: 31.7, currency: "PEN" }, code: "XK9042" });
  await pump();
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject({ status: "confirmed" });
  const text = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
  expect(text).toContain("wallet_payment_match_evaluated");
  for (const secret of ["Zoila", "Marquina", "31.7", "XK9042", "Lucía"]) expect(text).not.toContain(secret);
});

test("a report whose buyer name matches a read payment of the order total is confirmed by the report event", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner, { report: false, buyerName: "Lucia Quispe" });
  await readPayment(owner, { code: null });
  await pump();
  await order.report();
  await pump();
  expect(await aggregate(owner, order.orderId)).toMatchObject({ paymentStatus: "paid", payments: [{ status: "confirmed", data: { confirmedBy: { kind: "system" }, walletPayment: { code: null } } }] });
});

test("a read payment arriving after the report confirms it by the payment event", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner, { buyerName: "Pérez María" });
  await pump();
  await readPayment(owner, { senderName: "María Torres Pérez" });
  await pump();
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject({ status: "confirmed", data: { confirmedBy: { kind: "system" } } });
});

test("a report of another buyer name is left pending", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner, { buyerName: "Ana Rojas" });
  await readPayment(owner);
  await pump();
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject({ status: "reported", data: { amountMismatch: null } });
});

test("stores the notice and keeps it after the sweep deletes the read payment", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner);
  const id = await readPayment(owner, { amount: { amount: 20, currency: "PEN" } });
  await pump();
  const expected = { status: "reported", data: { amountMismatch: { provider: "yape", amount: { amount: 20, currency: "PEN" }, code: "482", occurredAt: expect.any(String) } } };
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject(expected);
  expect((await stored(owner, id))[0]).toMatchObject({ consumedAt: null, amount: "20.00" });
  await inTenant(owner.companyId, () => prisma.$executeRaw`DELETE FROM "WalletPaymentEvent"`);
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject(expected);
  await readPayment(owner, { code: "777" });
  await pump();
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject(expected);
});

test("a competitor outside its own guards does not block the confirmation", async () => {
  const owner = await createSeller();
  const first = await reportedOrder(owner);
  await readPayment(owner);
  // Created after the read payment: it can never pair with it, so it cannot compete for it.
  const late = await reportedOrder(owner);
  await pump();
  expect((await aggregate(owner, first.orderId)).payments[0]).toMatchObject({ status: "confirmed", data: { confirmedBy: { kind: "system" } } });
  expect((await aggregate(owner, late.orderId)).payments[0]).toMatchObject({ status: "reported" });
});

test("a whole report evaluation with 100 unused payments that do not decrypt finishes well under the 5 s transaction timer", async () => {
  const owner = await createSeller();
  const order = await reportedOrder(owner, { report: false });
  await sleep(15);
  await inTenant(owner.companyId, () => prisma.$executeRaw`INSERT INTO "WalletPaymentEvent" ("id", "provider", "amount", "currency", "senderName", "code", "occurredAt", "receivedAt")
    SELECT gen_random_uuid(), 'yape', 25, 'PEN', pgp_sym_encrypt('x', 'another key'), NULL, now(), now() FROM generate_series(1, 100)`);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const started = performance.now();
  await order.report();
  await pump();
  expect(performance.now() - started).toBeLessThan(3000);
  expect(error.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "wallet_payment_stored_invalid")).toHaveLength(100);
  expect((await aggregate(owner, order.orderId)).payments[0]).toMatchObject({ status: "reported" });
});

const addWallet = (owner: Seller, name: string, position: number) => inTenant(owner.companyId, async () => {
  const image = await prisma.image.create({ data: { id: randomUUID(), storageKey: `test/${randomUUID()}` } });
  const id = randomUUID();
  const now = new Date();
  await prisma.companyPaymentMethod.create({ data: { id, kind: "digital_wallet", name, nameKey: name.toLowerCase().replace(/\s/g, ""), visibleToBuyers: true, position, walletProvider: "yape",
    imageId: image.id, details: { provider: "Yape", holder: "Rosa Díaz" }, createdAt: now, updatedAt: now } });
  return id;
});

test("attaches the method on an automatic Yape confirmation with one Yape wallet", async () => {
  const owner = await createSeller();
  const methodId = await addWallet(owner, "Yape Rosa", 0);
  const order = await reportedOrder(owner);
  await readPayment(owner);
  await pump();
  const confirmed = await aggregate(owner, order.orderId);
  expect(confirmed.payments[0]).toMatchObject({ status: "confirmed", method: "digital_wallet", walletProvider: "yape" });
  const names = await (await call(`/api/orders/${order.orderId}/payment-methods`, owner.cookie)).json();
  expect(names).toEqual({ payments: [{ paymentId: order.paymentId, kind: "digital_wallet", paymentMethod: { id: methodId, name: "Yape Rosa" } }] });
});

test("an automatic Yape confirmation with two Yape wallets records only the provider", async () => {
  const owner = await createSeller();
  await addWallet(owner, "Yape Rosa", 0); await addWallet(owner, "Yape Carla", 1);
  const order = await reportedOrder(owner);
  await readPayment(owner);
  await pump();
  expect(await (await call(`/api/orders/${order.orderId}/payment-methods`, owner.cookie)).json())
    .toEqual({ payments: [{ paymentId: order.paymentId, kind: "digital_wallet", paymentMethod: null }] });
});

/**
 * A delivered order whose screen payment was voided, waiting for the buyer's report. A read payment confirms only the whole total of an order
 * with nothing confirmed, so this is how one completes an order that was already delivered.
 */
async function deliveredAndUnpaid(owner: Seller) {
  await inTenant(owner.companyId, () => orders.automaticIssue.saveSince(new Date()));
  const order = await reportedOrder(owner, { report: false });
  const access = { companyId: owner.companyId, userId: owner.userId };
  const paymentId = randomUUID() as PaymentId;
  const paid = await inTenant(owner.companyId, () => orders.registerPayment({ orderId: order.orderId, paymentId,
    amount: { amount: 10, currency: "PEN" }, choice: { kind: "catalog", method: "bank_transfer" }, deductStockIfPartial: false }, access));
  expect(paid.success).toBe(true);
  const delivered = await inTenant(owner.companyId, () => orders.deliver(order.orderId, access));
  expect(delivered, JSON.stringify(delivered)).toMatchObject({ success: true });
  expect((await inTenant(owner.companyId, () => orders.voidPayment({ orderId: order.orderId, paymentId }, access))).success).toBe(true);
  await order.report();
  expect(await requestOf(owner, order.orderId)).toMatchObject({ state: "waiting", attended: true });
  return order;
}
const requestOf = (owner: Seller, orderId: string) => inTenant(owner.companyId, () => prisma.orderDocumentRequest.findFirst({ where: { orderId } }));

test("the automatic match that completes a delivered order leaves its document request due, for nobody in front of a screen", async () => {
  const owner = await createSeller();
  const order = await deliveredAndUnpaid(owner);
  await readPayment(owner);
  await pump();
  expect(await requestOf(owner, order.orderId)).toMatchObject({ state: "due", attended: false });
});

test("«Es este pago» that completes a delivered order leaves its document request due, for the seller on the screen", async () => {
  const owner = await createSeller();
  const order = await deliveredAndUnpaid(owner);
  // Read with another name, so only the seller's pick pairs it.
  const id = await readPayment(owner, { senderName: "Otra Persona Distinta" });
  await pump();
  expect(await requestOf(owner, order.orderId)).toMatchObject({ state: "waiting" });
  expect((await call(`/api/orders/${order.orderId}/payments/${order.paymentId}/wallet-match`, owner.cookie, { walletPaymentId: id })).status).toBe(200);
  expect(await requestOf(owner, order.orderId)).toMatchObject({ state: "due", attended: true });
});
