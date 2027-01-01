import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { app } from "@core/src/app";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { ensureCustomerForContact } from "@core/src/features/contacts/infrastructure/contact-repository";
import { deliverySettings } from "@core/src/features/delivery-settings";
import { deleteCouriers, insertAgency, insertCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { orders, takenOrders, matchReceivedWalletPaymentHandler, matchReportedPaymentHandler } from "@core/src/features/orders/composition";
import { parseRatedDeliverySelection, type RatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { ImageId, ReportedCapture } from "@core/src/features/orders/domain/payment";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { VariantId } from "@core/src/features/products/domain/product";

const district = "040103"; // Cayma
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Taken order server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const queue: { name: string; payload: { companyId: string } }[] = [];
const context = { signal: new AbortController().signal, attempt: 1 };
const metadata = { eventId: "test", occurredAt: new Date().toISOString() };
/** What the worker would run for the matching events published after a commit. */
async function pump() {
  for (let event = queue.shift(); event; event = queue.shift()) {
    const handled = event.name === "payment_reported" ? await matchReportedPaymentHandler(event.payload as never, metadata, context)
      : event.name === "wallet_payment_received" ? await matchReceivedWalletPaymentHandler(event.payload as never, metadata, context) : ok(undefined);
    expect(handled.success).toBe(true);
  }
}

let courierId: string;
let agencyId: string;
const fixtures: (() => Promise<void>)[] = [];
beforeAll(async () => {
  courierId = await insertCourier("Shalom");
  agencyId = await insertAgency({ courierId, name: "Shalom Cayma", districtCode: district });
});
beforeEach(() => {
  queue.length = 0;
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => { queue.push({ name, payload } as never); return ok(undefined); });
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  for (const cleanup of fixtures.reverse()) await cleanup();
  await deleteCouriers([courierId]);
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

/** A store that ships to Cayma by agency for S/ 8.00, with a product of S/ 35.00. */
async function store() {
  const companyId = randomUUID() as CompanyId;
  const variantId = randomUUID();
  const email = `taken-order-${randomUUID()}@example.test`;
  const password = "test-password-123";
  const json = { origin, "content-type": "application/json" };
  const run = <T>(work: () => PromiseLike<T>): Promise<T> => withTenantIsolation(companyId, async () => await work());
  await run(() => createTestCompany({ data: { id: companyId, name: "Kira", country: "PE", catalogSubdomain: `taken-${companyId.slice(0, 8)}` } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  const userId = (await signup.json()).user.id as UserId;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const seller = { companyId, userId };
  await run(async () => {
    await seedProduct({ name: "Polo", variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 35, qrCode: variantId, stock: 20n }] });
    expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: false }, agency: { enabled: true }, store: { enabled: false, pickupPoint: null } }, seller)).success).toBe(true);
    const saved = await deliverySettings.saveZones({ expectedVersion: 1, zones: [{ kind: "new", name: "Arequipa", enabled: true, districtCodes: [district], options: [
      { kind: "new", method: "agency", name: "Agencia", enabled: true, price: pen(8), deliveryPayment: "prepaid", extraFee: null, agencyIds: [agencyId] }] }] }, seller);
    expect(saved.success).toBe(true);
    await prisma.deliveryOption.updateMany({ data: { dispatchWeekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2 } });
  });
  fixtures.push(() => run(async () => {
    await prisma.$executeRaw`DELETE FROM "WalletPaymentEvent"`;
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.deliveryRate.deleteMany();
    await prisma.quotation.deleteMany();
    await prisma.deliveryOptionAgency.deleteMany();
    await prisma.deliveryOption.deleteMany();
    await prisma.deliveryZoneDistrict.deleteMany();
    await prisma.deliveryZone.deleteMany();
    await prisma.companyCourier.deleteMany();
    await prisma.companyDeliverySettings.deleteMany();
    await prisma.companyPaymentMethod.deleteMany();
    await prisma.image.deleteMany();
    await deleteSeededProducts();
    await systemPrisma.user.delete({ where: { id: userId } });
    await prisma.contact.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  }));

  /** An order of a WhatsApp chat: its contact and phone, no name, no delivery. */
  async function chatOrder() {
    const contactId = randomUUID();
    return run(async () => {
      const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: randomUUID() as OrderId,
        items: [{ variantId: variantId as VariantId, quantity: 1 as PositiveInteger }] }, seller);
      if (!created.success) throw new Error(created.error.message);
      await prisma.contact.create({ data: { id: contactId, whatsappAccountId: `${contactId}@lid`, whatsappLid: `${contactId}-2@lid` } });
      const customer = await withinTransaction(() => ensureCustomerForContact(contactId as never));
      if (!customer.success) throw new Error("Fixture customer failed");
      await prisma.orderBuyer.create({ data: { orderId: created.data.id, contactId, phone: "+51987654321" } });
      // As an order of a chat that never had its link sent.
      await prisma.order.update({ where: { id: created.data.id }, data: { customerId: customer.data.customerId, checkoutEnabledAt: null } });
      return { companyId, orderId: created.data.id };
    });
  }
  /** The agency as quoted now, with the price the buyer was told. */
  async function agencyDelivery(expected = 8): Promise<{ selection: RatedDeliverySelection; expectedPrice: ReturnType<typeof pen> }> {
    const quote = await run(() => deliverySettings.createQuotation({ companyId, country: "PE", districtCode: district, address: null, instructions: null }));
    if (!quote.success) throw new Error(quote.error.message);
    const selection = parseRatedDeliverySelection({ method: "agency", rateId: quote.data.rates[0]!.rate.id, districtCode: district, agencyId,
      recipient: { name: "Carla Ríos", phone: "+51987654321", identity: { kind: "document", documentType: "national_id", document: "45678912" } } });
    if (!selection.success) throw new Error(selection.error.message);
    return { selection: selection.data, expectedPrice: pen(expected) };
  }
  async function capture(access: Readonly<{ orderId: OrderId }>, data: Partial<ReportedCapture> = {}, messageId = randomUUID() as ChatMessageId) {
    const imageId = randomUUID() as ImageId;
    return run(async () => {
      await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } });
      const registered = await withinTransaction(() => takenOrders.registerTakenCapture({ orderId: access.orderId, messageId, receiptImageId: imageId,
        capture: { contentHash: randomUUID(), operationNumber: null, amount: pen(35), paidAt: null, ...data } }, { companyId }));
      if (!registered.success) throw new Error(registered.error.message);
      return { ...registered.data, paymentId: messageId as string as PaymentId };
    });
  }
  async function walletPayment(amount: number) {
    await new Promise((resolve) => setTimeout(resolve, 15));
    const response = await fetch(`${base}/api/wallet-payments`, { method: "POST", headers: { ...json, cookie },
      body: JSON.stringify({ id: randomUUID(), provider: "yape", amount: pen(amount), senderName: "Carla Ríos Mamani", code: "482", occurredAt: new Date().toISOString() }) });
    expect([200, 201]).toContain(response.status);
  }
  const state = (orderId: OrderId) => run(async () => {
    const row = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { payments: true, buyer: true } });
    return { total: Number(row.total), confirmedAt: row.checkoutConfirmedAt, enabledAt: row.checkoutEnabledAt, buyer: row.buyer, delivery: row.delivery as Record<string, unknown> | null,
      day: row.scheduledDispatchDate, customerId: row.customerId, payments: row.payments };
  });
  const customers = () => run(() => prisma.customer.findMany());
  return { seller, run, chatOrder, agencyDelivery, capture, walletPayment, state, customers };
}

const carla = { name: "Carla Ríos", phone: "+51987654321" };

test("name and delivery are saved without confirming or changing the customer", async () => {
  const shop = await store();
  const access = await shop.chatOrder();
  const before = await shop.customers();
  const saved = await takenOrders.saveTakenDetails({ buyer: carla, delivery: await shop.agencyDelivery() }, access);
  expect(saved).toMatchObject({ success: true, data: { total: pen(43), totalRaisedAfterPayment: false } });
  const stored = await shop.state(access.orderId);
  expect(stored).toMatchObject({ total: 43, confirmedAt: null, enabledAt: null, buyer: { name: "Carla Ríos" },
    delivery: { method: "agency", agency: { name: "Shalom Cayma" }, recordedBy: { kind: "buyer" } } });
  // The first day the option offers.
  expect(stored.day).not.toBeNull();
  expect(await shop.customers()).toEqual(before);
  // Name and delivery alone do not confirm: there is no payment.
  expect(await takenOrders.completeTakenOrder(access)).toEqual(ok({ confirmed: false, reportsPublished: 0 }));
});

test("a dispatch day of the seller stays while the option offers it", async () => {
  const shop = await store();
  const access = await shop.chatOrder();
  const schedule = (day: string) => shop.run(() => prisma.order.update({ where: { id: access.orderId }, data: { scheduledDispatchDate: new Date(day) } }));
  const take = async () => {
    const saved = await takenOrders.saveTakenDetails({ buyer: carla, delivery: await shop.agencyDelivery() }, access);
    if (!saved.success) throw new Error(saved.error.message);
    return saved.data;
  };
  const first = (await take()).savedDay!;
  expect(first).not.toBeNull();
  const later = new Date(Date.parse(first) + 2 * 86_400_000).toISOString().slice(0, 10);
  await schedule(later);
  expect(await take()).toMatchObject({ savedDay: null, order: { scheduledDispatchDate: later } });
  expect((await shop.state(access.orderId)).day).toEqual(new Date(later));
  // A day the option does not offer: one that already passed.
  await schedule("2020-01-01");
  expect(await take()).toMatchObject({ savedDay: first, order: { scheduledDispatchDate: first } });
  expect((await shop.state(access.orderId)).day).toEqual(new Date(first));
});

test("a changed price saves nothing", async () => {
  const shop = await store();
  const access = await shop.chatOrder();
  const delivery = await shop.agencyDelivery(8);
  await shop.run(async () => {
    await prisma.deliveryOption.updateMany({ data: { priceAmount: 10 } });
    await prisma.companyDeliverySettings.updateMany({ data: { version: { increment: 1 } } });
  });
  const fresh = await shop.agencyDelivery(8);
  for (const choice of [delivery, fresh]) {
    const refused = await takenOrders.saveTakenDetails({ buyer: carla, delivery: choice }, access);
    expect(refused.success).toBe(false);
    if (!refused.success) expect(["TOTAL_CHANGED", "RATE_UNAVAILABLE"]).toContain(refused.error.code);
  }
  expect(await shop.state(access.orderId)).toMatchObject({ total: 35, delivery: null, buyer: { name: null } });
});

test("a report is confirmed only after its order gets delivery and name", async () => {
  const shop = await store();
  const access = await shop.chatOrder();
  await shop.run(() => prisma.orderBuyer.updateMany({ data: { name: carla.name } }));
  await shop.capture(access);
  await shop.walletPayment(35);
  await pump();
  expect(await takenOrders.completeTakenOrder(access)).toEqual(ok({ confirmed: false, reportsPublished: 0 }));
  await pump();
  expect(await shop.state(access.orderId)).toMatchObject({ confirmedAt: null, payments: [{ status: "reported" }] });
  expect((await takenOrders.saveTakenDetails({ buyer: null, delivery: await shop.agencyDelivery() }, access)).success).toBe(true);
  await shop.walletPayment(43);
  queue.length = 0;
  expect(await takenOrders.completeTakenOrder(access)).toEqual(ok({ confirmed: true, reportsPublished: 1 }));
  await pump();
  const stored = await shop.state(access.orderId);
  expect(stored.payments).toMatchObject([{ status: "confirmed" }]);
  expect(Number(stored.payments[0]!.amount)).toBe(43);
});

test("the order is confirmed by the buyer whether the capture arrives first or last", async () => {
  const shop = await store();
  const captureFirst = await shop.chatOrder();
  await shop.capture(captureFirst);
  expect(await takenOrders.completeTakenOrder(captureFirst)).toEqual(ok({ confirmed: false, reportsPublished: 0 }));
  expect((await takenOrders.saveTakenDetails({ buyer: carla, delivery: await shop.agencyDelivery() }, captureFirst)).success).toBe(true);
  expect(await takenOrders.completeTakenOrder(captureFirst)).toEqual(ok({ confirmed: true, reportsPublished: 1 }));
  // Repeating it confirms nothing again.
  expect(await takenOrders.completeTakenOrder(captureFirst)).toEqual(ok({ confirmed: false, reportsPublished: 1 }));

  const captureLast = await shop.chatOrder();
  expect((await takenOrders.saveTakenDetails({ buyer: carla, delivery: await shop.agencyDelivery() }, captureLast)).success).toBe(true);
  await shop.capture(captureLast, { amount: pen(43) });
  expect(await takenOrders.completeTakenOrder(captureLast)).toEqual(ok({ confirmed: true, reportsPublished: 1 }));

  for (const access of [captureFirst, captureLast]) {
    const stored = await shop.state(access.orderId);
    expect(stored.confirmedAt).not.toBeNull();
    expect(stored.enabledAt).not.toBeNull();
    // Its link shows what it shows after paying there.
    expect(await orders.getCheckoutView(access)).toMatchObject({ success: true, data: { state: { kind: "confirmed" }, total: pen(43) } });
    expect(await orders.getBuyerPaymentView(access.orderId, access.companyId)).toMatchObject({ success: true });
  }
});

test("the seller completing the delivery in the web lets the report be compared", async () => {
  const shop = await store();
  const access = await shop.chatOrder();
  await shop.run(() => prisma.orderBuyer.updateMany({ data: { name: carla.name } }));
  await shop.capture(access, { amount: pen(43) });
  const { selection, expectedPrice } = await shop.agencyDelivery();
  const set = await shop.run(() => orders.setDelivery({ orderId: access.orderId, change: { kind: "replace", selection, expectedPrice }, dispatch: { kind: "unstated" } }, shop.seller));
  expect(set.success).toBe(true);
  await shop.walletPayment(43);
  queue.length = 0;
  expect(await takenOrders.completeTakenOrder(access)).toEqual(ok({ confirmed: true, reportsPublished: 1 }));
  await pump();
  expect((await shop.state(access.orderId)).payments).toMatchObject([{ status: "confirmed" }]);
});

test("the same image or operation number adds no payment", async () => {
  const shop = await store();
  const access = await shop.chatOrder();
  const first = await shop.capture(access, { contentHash: "image-a", operationNumber: "123456" });
  expect(first.kind).toBe("registered");
  expect((await shop.capture(access, { contentHash: "image-a" })).kind).toBe("repeated");
  expect((await shop.capture(access, { operationNumber: "123456" })).kind).toBe("repeated");
  const rejected = await shop.run(() => orders.rejectPayment({ orderId: access.orderId, paymentId: first.paymentId, reason: null }, shop.seller));
  expect(rejected.success).toBe(true);
  expect((await shop.capture(access, { contentHash: "image-a" })).kind).toBe("repeated");
  expect((await shop.capture(access, { operationNumber: "123456" })).kind).toBe("repeated");
  const stored = await shop.state(access.orderId);
  // Rejecting keeps what was read, to compare the next capture.
  expect(stored.payments).toMatchObject([{ status: "rejected", data: { report: { capture: { contentHash: "image-a", operationNumber: "123456" } } } }]);
  expect((await shop.capture(access)).kind).toBe("registered");
  expect(await takenOrders.readTakenOrder(access.orderId, access)).toMatchObject({ success: true, data: { payment: { paidAmount: pen(0), balanceDue: pen(35) } } });
});
