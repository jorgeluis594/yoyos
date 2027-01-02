import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, expect, test } from "vitest";
import { branchesHeader } from "@shared/contracts/branches";
import { deliveryDispatchHeader } from "@shared/contracts/delivery-dispatch";
import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";
import { orderAggregateSchema } from "@shared/contracts/orders";
import { parseAsClient } from "@core/src/features/orders/presentation/main-order-schema.fixture";
import { quotationResponseSchema } from "@shared/contracts/quotations";
import { offeredDispatchDays } from "@shared/dispatch-days";
import { salesCalendarDay } from "@shared/orders-date";
import { app } from "@core/src/app";
import { branchesFeature } from "@core/src/features/business-features/composition";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { orders } from "@core/src/features/orders/composition";
import { deleteAgencies, insertAgency, seededCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { OrderId, CompanyId, UserId } from "@core/src/features/orders/domain/order";

const shalomId = (await seededCourier("shalom")).id;
const everyDay = offeredDispatchDays({ weekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2 }, salesCalendarDay(new Date())).days;
const [firstDay, secondDay] = [everyDay[0], everyDay[1]!];
const district = "150122";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Delivery test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const fixtures: (() => Promise<void>)[] = [];
const agencies: string[] = [];

afterAll(async () => {
  for (const cleanup of fixtures.reverse()) await cleanup();
  await deleteAgencies(agencies);
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
}, 60_000);

type Client = Readonly<{ cookie?: string; dispatch?: boolean; branches?: boolean; authors?: boolean }>;
const call = (path: string, client: Client, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(`${base}${path}`, { method, headers: { origin, ...client.cookie ? { cookie: client.cookie } : {}, ...client.dispatch ? { [deliveryDispatchHeader]: "1" } : {}, ...client.authors ? { [orderFulfillmentAuthorsHeader]: "1" } : {}, ...client.branches ? { [branchesHeader]: "1" } : {},
    ...body === undefined ? {} : { "content-type": "application/json" } }, ...body === undefined ? {} : { body: JSON.stringify(body) } });

/** A store that ships at home for 8 soles and, when asked, through a Shalom agency for 12: both dispatch every day with 2 days of transit. */
async function store() {
  const companyId = randomUUID(), variantId = randomUUID(), zoneId = randomUUID(), homeOptionId = randomUUID(), agencyOptionId = randomUUID(), companyCourierId = randomUUID();
  const email = `order-delivery-${randomUUID()}@example.test`, password = "test-password-123";
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  await run(() => createTestCompany({ data: { id: companyId, name: "Dispatch orders", country: "PE" } }));
  expect((await call("/api/auth/sign-up/email", {}, { name: "Seller", email, password })).status).toBe(200);
  const user = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const cookie = (await call("/api/auth/sign-in/email", {}, { email, password })).headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Session missing");
  const agencyId = await insertAgency({ courierId: shalomId, name: "Shalom Miraflores", districtCode: district });
  agencies.push(agencyId);
  const plan = { dispatchWeekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2, priceCurrency: "PEN" as const, enabled: true, zoneId, companyId };
  await run(async () => {
    await seedProduct({ id: randomUUID(), name: "Camisa", qrCode: variantId, variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 10, qrCode: `q-${variantId}`, stock: 20n }] });
    await prisma.companyDeliverySettings.create({ data: { companyId, homeEnabled: true, agencyEnabled: true, storeEnabled: false, version: 1 } });
    await prisma.deliveryZone.create({ data: { id: zoneId, companyId, name: "Lima", enabled: true } });
    await prisma.deliveryZoneDistrict.create({ data: { companyId, zoneId, districtCode: district } });
    await prisma.companyCourier.create({ data: { id: companyCourierId, companyId, courierId: shalomId, enabled: true } });
    await prisma.deliveryOption.create({ data: { ...plan, id: homeOptionId, method: "home", name: "Motorizado", priceAmount: 8 } });
    await prisma.deliveryOption.create({ data: { ...plan, id: agencyOptionId, method: "agency", name: "Shalom", priceAmount: 12, courierId: shalomId } });
    await prisma.deliveryOptionAgency.create({ data: { companyId, optionId: agencyOptionId, agencyId } });
  });
  fixtures.push(() => run(async () => {
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await deleteSeededProducts();
    await prisma.deliveryRate.deleteMany();
    await prisma.quotation.deleteMany();
    await prisma.deliveryOptionAgency.deleteMany();
    await prisma.deliveryOption.deleteMany();
    await prisma.deliveryZoneDistrict.deleteMany();
    await prisma.deliveryZone.deleteMany();
    await prisma.companyCourier.deleteMany();
    await prisma.companyDeliverySettings.deleteMany();
    await systemPrisma.user.delete({ where: { id: user.id } });
    await prisma.branch.deleteMany();
    await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  }));
  const seller: Client = { cookie }, current: Client = { cookie, dispatch: true };
  const context = { companyId: companyId as CompanyId, userId: user.id as UserId };

  const createOrder = async (extra: Record<string, unknown> = {}, client: Client = current) => {
    const id = randomUUID();
    const response = await call("/api/orders", client, { id, items: [{ variantId, quantity: 1 }], ...extra });
    expect(response.status).toBe(201);
    return { id, body: await response.json() as Record<string, unknown> };
  };
  const rates = async () => quotationResponseSchema.parse(await (await call("/api/quotations", seller, { destination: { country: "PE", districtCode: district } })).json()).rates;
  const homeDelivery = async () => {
    const rate = (await rates()).find((entry) => entry.method === "home")!;
    return { delivery: { method: "home" as const, rateId: rate.id, recipient: { name: "Ana", phone: "999", identity: { kind: "absent" as const } },
      destination: { districtCode: district, address: "Av. Lima 123", instructions: null } }, expectedPrice: { amount: 8, currency: "PEN" as const } };
  };
  const agencyDelivery = async () => {
    const rate = (await rates()).find((entry) => entry.method === "agency")!;
    return { delivery: { method: "agency" as const, rateId: rate.id, agencyId, districtCode: district,
      recipient: { name: "Ana", phone: "999", identity: { kind: "document" as const, documentType: "national_id" as const, document: "12345678" } } },
    expectedPrice: { amount: 12, currency: "PEN" as const } };
  };
  const putDelivery = (orderId: string, body: unknown, client: Client = current) => call(`/api/orders/${orderId}/delivery`, client, body, "PUT");
  const read = async (orderId: string, client: Client = current) => orderAggregateSchema.parse(await (await call(`/api/orders/${orderId}/aggregate`, client)).json());
  const stored = (orderId: string) => run(() => prisma.order.findUniqueOrThrow({ where: { id: orderId } }));
  const day = async (orderId: string) => {
    const row = await stored(orderId);
    return [row.scheduledDispatchDate?.toISOString().slice(0, 10) ?? null, row.deliveryTransitDays];
  };
  return { companyId, variantId, companyCourierId, homeOptionId, seller, current, context, run, createOrder, homeDelivery, agencyDelivery, putDelivery, read, stored, day };
}

test("every route that answers an order carries the transit time only with the header", async () => {
  const f = await store();
  for (const client of [f.current, f.seller]) {
    const expectKey = (body: unknown) => expect(Object.hasOwn(body as object, "deliveryTransitDays")).toBe(client.dispatch === true);
    const { id, body } = await f.createOrder({}, client);
    expectKey(body);
    const answer = async (response: Response) => { expect(response.status).toBe(200); return await response.json() as { order?: unknown }; };
    expectKey(await answer(await f.putDelivery(id, await f.homeDelivery(), client)));
    expectKey(await answer(await call(`/api/orders/${id}/aggregate`, client)));
    expectKey((await answer(await call(`/api/orders/${id}/payments`, client, { paymentId: randomUUID(), amount: { amount: 5, currency: "PEN" },
      method: "digital_wallet", deductStockIfPartial: false }))).order);
    const current = await f.read(id);
    expectKey((await answer(await call(`/api/orders/${id}/items`, client, { version: 1, base: current.revisions.items, lines: [{ variantId: f.variantId, quantity: 2 }] }, "PATCH"))).order);
    expectKey(await answer(await call(`/api/orders/${id}/shipping`, client, { scheduledDispatchDate: firstDay }, "PATCH")));
    expectKey(await answer(await call(`/api/orders/${id}/cancel`, client, undefined, "POST")));
  }
}, 60_000);

test("an installed app assigns a delivery without a day and the saved day stays", async () => {
  const f = await store();
  const { id } = await f.createOrder({ scheduledDispatchDate: firstDay }, f.seller);
  expect((await f.putDelivery(id, await f.homeDelivery(), f.seller)).status).toBe(200);
  expect(await f.day(id)).toEqual([firstDay, 2]);
  expect(await f.read(id)).toMatchObject({ scheduledDispatchDate: firstDay, deliveryTransitDays: 2 });
});

test("moving the day keeps price, agency and author, and an amendment quotes nothing", async () => {
  const f = await store();
  const { id } = await f.createOrder();
  expect((await f.putDelivery(id, { ...await f.agencyDelivery(), scheduledDispatchDate: firstDay })).status).toBe(200);
  const before = await f.read(id);
  expect((await f.putDelivery(id, { scheduledDispatchDate: secondDay })).status).toBe(200);
  expect(await f.read(id)).toMatchObject({ delivery: before.delivery, total: before.total, scheduledDispatchDate: secondDay, deliveryTransitDays: 2 });
  await f.run(() => prisma.deliveryOption.updateMany({ data: { enabled: false } }));
  const recipient = { name: "Ana Pérez", phone: "988", identity: { kind: "document", documentType: "national_id", document: "12345678" } };
  expect((await f.putDelivery(id, { amendment: { method: "agency", recipient } })).status).toBe(200);
  expect(await f.read(id)).toMatchObject({ total: before.total, scheduledDispatchDate: secondDay,
    delivery: { recipient, agency: before.delivery?.method === "agency" ? before.delivery.agency : null } });
});

test("the delivery and its day are saved together or not at all", async () => {
  const f = await store();
  const { id } = await f.createOrder();
  const refused = await f.putDelivery(id, { ...await f.homeDelivery(), expectedPrice: { amount: 1, currency: "PEN" }, scheduledDispatchDate: firstDay });
  expect(refused.status).toBeGreaterThanOrEqual(400);
  expect(await f.stored(id)).toMatchObject({ delivery: null, scheduledDispatchDate: null, deliveryTransitDays: null });
  expect((await f.putDelivery(id, { ...await f.homeDelivery(), scheduledDispatchDate: firstDay })).status).toBe(200);
  expect(await f.day(id)).toEqual([firstDay, 2]);
});

test("the web edit and the app route save the day of an order without delivery", async () => {
  const f = await store();
  const other = await store();
  const { id } = await f.createOrder();
  for (const day of [firstDay, secondDay, null]) {
    expect((await f.putDelivery(id, { scheduledDispatchDate: day })).status).toBe(200);
    expect(await f.read(id)).toMatchObject({ delivery: null, scheduledDispatchDate: day, deliveryTransitDays: null });
  }
  for (const day of [firstDay, secondDay, null]) {
    const revision = (await f.run(async () => {
      const found = await orders.getAggregate(id as OrderId, f.context);
      if (!found.success) throw new Error(found.error.message);
      return orders.revisions(found.data);
    })).delivery;
    const edited = await f.run(() => orders.edit({ orderId: id as OrderId, delivery: { base: revision, dispatch: { kind: "stated", day } } },
      { ...f.context, userName: "Seller", discountAuthority: "unlimited" }));
    expect(edited).toMatchObject({ success: true, data: { order: { delivery: null, scheduledDispatchDate: day } } });
    expect(await f.day(id)).toEqual([day, null]);
  }
  expect((await other.putDelivery(id, { scheduledDispatchDate: firstDay })).status).toBe(404);
});

test("a day alone added to a delivery without transit time stores the copied one", async () => {
  const f = await store();
  await f.run(() => prisma.deliveryOption.updateMany({ data: { dispatchWeekdays: [], transitDays: null } }));
  const { id } = await f.createOrder();
  expect((await f.putDelivery(id, await f.homeDelivery())).status).toBe(200);
  expect(await f.day(id)).toEqual([null, null]);
  await f.run(() => prisma.deliveryOption.updateMany({ where: { id: f.homeOptionId }, data: { dispatchWeekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 3 } }));
  expect((await f.putDelivery(id, { scheduledDispatchDate: firstDay })).status).toBe(200);
  expect(await f.day(id)).toEqual([firstDay, 3]);
});

test("a day alone and an amendment do not wait for a settings save", async () => {
  const f = await store();
  const { id } = await f.createOrder();
  expect((await f.putDelivery(id, { ...await f.homeDelivery(), scheduledDispatchDate: firstDay })).status).toBe(200);
  const settingsSave = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await settingsSave.connect();
  try {
    await settingsSave.query("BEGIN");
    await settingsSave.query('SELECT 1 FROM "CompanyDeliverySettings" WHERE "companyId" = $1 FOR UPDATE', [f.companyId]);
    expect((await f.putDelivery(id, { scheduledDispatchDate: secondDay })).status).toBe(200);
    expect((await f.putDelivery(id, { amendment: { method: "home", recipient: { name: "Ana", phone: "977", identity: { kind: "absent" } }, address: "Jr. Cusco 5", instructions: null } })).status).toBe(200);
  } finally {
    await settingsSave.end();
  }
});

test("a shipped or cancelled order refuses a new day in its delivery", async () => {
  const f = await store();
  const shipped = await f.createOrder({ delivery: await f.homeDelivery() });
  expect((await call(`/api/orders/${shipped.id}/payments`, f.current, { paymentId: randomUUID(), amount: { amount: 18, currency: "PEN" },
    method: "digital_wallet", deductStockIfPartial: false })).status).toBe(200);
  expect((await call(`/api/orders/${shipped.id}/shipping`, f.current, { status: "shipped" }, "PATCH")).status).toBe(200);
  const cancelled = await f.createOrder();
  expect((await call(`/api/orders/${cancelled.id}/cancel`, f.current, undefined, "POST")).status).toBe(200);
  for (const [orderId, code] of [[shipped.id, "DELIVERY_LOCKED"], [cancelled.id, "ORDER_CANCELLED"]] as const) {
    const before = await f.day(orderId);
    for (const body of [{ scheduledDispatchDate: firstDay }, { ...await f.homeDelivery(), scheduledDispatchDate: firstDay }]) {
      const refused = await f.putDelivery(orderId, body);
      expect(await refused.json()).toMatchObject({ code });
    }
    expect(await f.day(orderId)).toEqual(before);
  }
});

test("the courier filter finds orders saved before and after the conversion", async () => {
  const f = await store();
  const listed = async () => ((await (await call(`/api/orders/mixed?courierId=${f.companyCourierId}`, f.current)).json()) as { items: { id: string }[] }).items.map((item) => item.id);
  const saved = await f.createOrder();
  expect((await f.putDelivery(saved.id, await f.agencyDelivery())).status).toBe(200);
  // The snapshot an order saved before the conversion: it names the same company courier, and writing its day keeps it.
  const earlier = await f.createOrder();
  const snapshot = (await f.stored(saved.id)).delivery!;
  await f.run(() => prisma.order.update({ where: { id: earlier.id }, data: { delivery: snapshot, deliveryCost: 12, deliveryCharge: 12, total: 22 } }));
  expect((await f.putDelivery(earlier.id, { scheduledDispatchDate: firstDay })).status).toBe(200);
  expect((await listed()).sort()).toEqual([saved.id, earlier.id].sort());
});

test("each client gets only the keys its headers ask for", async () => {
  const f = await store();
  const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
  await switches.setFeature(f.companyId as CompanyId, branchesFeature, true);
  fixtures.push(() => switches.setFeature(f.companyId as CompanyId, branchesFeature, false).then(() => undefined));
  const clients = [["installed", f.seller, false, false], ["dispatch days only", f.current, true, false],
    ["current", { ...f.current, branches: true, authors: true }, true, true]] as const;
  for (const [name, client, dispatch, place] of clients) {
    const keys = (body: unknown) => ({ name, dispatch: Object.hasOwn(body as object, "deliveryTransitDays"), place: Object.hasOwn(body as object, "place") });
    const expected = { name, dispatch, place };
    const { id, body } = await f.createOrder({}, client);
    expect(keys(body)).toEqual(expected);
    const readsAuthors = "authors" in client;
    const assigned = await (await f.putDelivery(id, await f.homeDelivery(), client)).json();
    parseAsClient(assigned, readsAuthors);
    expect(keys(assigned)).toEqual(expected);
    expect(keys(await (await f.putDelivery(id, { scheduledDispatchDate: secondDay }, client)).json())).toEqual(expected);
    expect(keys(await (await call(`/api/orders/${id}/aggregate`, client)).json())).toEqual(expected);
  }
});
