import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Seller notice server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const fixtures: { companyId: string; userId: string }[] = [];

async function seller() {
  const companyId = randomUUID();
  const email = `seller-notice-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Notices", country: "PE" } }); await seedMainPlaces(); });
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const messageWith = (outcomes: ChatMessageOutcomes) => withTenantIsolation(companyId, async () => {
    const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
    const chat = await prisma.chat.create({ data: { contactId: contact.id } });
    const messageId = randomUUID();
    await prisma.chatMessage.create({ data: { id: messageId, chatId: chat.id, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: "incoming",
      source: "contact", type: "text", text: "hola", uploadedByUserId: userId, sentAt: new Date(), receivedAt: new Date() } });
    await prisma.chatMessageOutcome.create({ data: { messageId, outcomes } });
    return messageId;
  });
  const orderWithNumber = (number: number) => withTenantIsolation(companyId, async () => {
    const id = randomUUID();
    await prisma.order.create({ data: { branchId: getCompanyId(), id, number: BigInt(number), sellerId: userId, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date() } });
    return id;
  });
  /** A message the provider brought: no uploader, from a buyer only the provider knows. */
  const providerMessage = (outcomes: ChatMessageOutcomes) => withTenantIsolation(companyId, async () => {
    const customer = await prisma.customer.create({ data: { id: randomUUID(), name: "Carla Ríos", createdAt: new Date() } });
    const contact = await prisma.contact.create({ data: { externalStorePhone: "+51900000001", externalUserId: randomUUID(), phone: "+51988111222", customerId: customer.id } });
    const chat = await prisma.chat.create({ data: { contactId: contact.id } });
    const messageId = randomUUID();
    await prisma.chatMessage.create({ data: { id: messageId, chatId: chat.id, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: "incoming",
      source: "contact", type: "image", photoState: "unavailable", sentAt: new Date("2026-12-31T02:04:00.000Z"), receivedAt: new Date() } });
    await prisma.chatMessageOutcome.create({ data: { messageId, outcomes } });
    return { messageId, chatId: chat.id };
  });
  const chatOrder = (chatId: string, number: number, completed: boolean) => withTenantIsolation(companyId, async () => {
    const id = randomUUID();
    const createdAt = new Date();
    await prisma.order.create({ data: { branchId: getCompanyId(), id, number: BigInt(number), sellerId: null, chatId, currency: "PEN", total: 10, itemsTotal: 10, createdAt, ...(completed ? { completedAt: createdAt } : {}) } });
    const variantId = [...(await seedProduct({ variants: [{}] })).variantIds][0]!;
    await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId, productName: "Gorra trucker", variantAttributes: {}, quantity: 1n, unitPrice: 10, subtotal: 10 } });
    return id;
  });
  return { companyId, userId, cookie, messageWith, orderWithNumber, providerMessage, chatOrder };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessageOutcome.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await deleteSeededProducts();
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await prisma.customer.deleteMany();
    });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const get = (cookie: string, messageId: string) => fetch(`${base}/api/seller-notices/${messageId}`, { headers: { cookie } });

test("GET /api/seller-notices/:messageId returns the order of an order notice and 404 for another company or a deleted order", async () => {
  const [a, b] = [await seller(), await seller()];
  const orderId = await a.orderWithNumber(1023);
  const ready = await a.messageWith([{ kind: "ready", orderId: orderId as never }]);

  const found = await get(a.cookie, ready);
  expect(found.status).toBe(200);
  expect(found.headers.get("cache-control")).toBe("no-store");
  expect(await found.json()).toEqual({ version: 1, target: { kind: "order", orderId } });

  expect((await get(b.cookie, ready)).status).toBe(404);
  expect(await (await get(b.cookie, ready)).json()).toMatchObject({ code: "NOTICE_NOT_FOUND" });

  await withTenantIsolation(a.companyId, async () => { await prisma.order.delete({ where: { id: orderId } }); });
  expect((await get(a.cookie, ready)).status).toBe(404);
});

test("GET /api/seller-notices/:messageId opens the message for a problem notice and finds nothing for a silent message", async () => {
  const user = await seller();
  const problem = await user.messageWith([{ kind: "variant_missing", productId: randomUUID() as never, identification: null }]);
  const silent = await user.messageWith([{ kind: "no_intent" }]);
  expect(await (await get(user.cookie, problem)).json()).toEqual({ version: 1, target: { kind: "message" } });
  expect((await get(user.cookie, silent)).status).toBe(404);
  expect((await get(user.cookie, randomUUID())).status).toBe(404);
});

test("GET /api/seller-notices/:messageId rejects an invalid id and an anonymous caller", async () => {
  const user = await seller();
  expect((await get(user.cookie, "not-a-uuid")).status).toBe(400);
  expect((await get("", randomUUID())).status).toBe(401);
});

const failed: ChatMessageOutcomes = [{ kind: "failed", errorCode: "PHOTO_UNAVAILABLE" }];
const customerMessage = (cookie: string, messageId: string) => fetch(`${base}/api/seller-notices/${messageId}/customer-message`, { headers: { cookie } });

test("the notice opens the open order and otherwise the customer message", async () => {
  const [a, b] = [await seller(), await seller()];
  const { messageId, chatId } = await a.providerMessage(failed);

  expect(await (await get(a.cookie, messageId)).json()).toEqual({ version: 1, target: { kind: "customer_message" } });
  const without = await customerMessage(a.cookie, messageId);
  expect(without.status).toBe(200);
  expect(without.headers.get("cache-control")).toBe("no-store");
  expect(await without.json()).toEqual({ version: 1, buyer: { name: "Carla Ríos", phone: "+51988111222", username: null },
    sentAt: "2026-12-31T02:04:00.000Z", content: "photo", latestOrder: null });

  const paid = await a.chatOrder(chatId, 1042, true);
  expect(await (await get(a.cookie, messageId)).json()).toEqual({ version: 1, target: { kind: "customer_message" } });
  expect(await (await customerMessage(a.cookie, messageId)).json()).toMatchObject({ latestOrder: { id: paid, number: 1042 } });

  const open = await a.chatOrder(chatId, 1043, false);
  expect(await (await get(a.cookie, messageId)).json()).toEqual({ version: 1, target: { kind: "order", orderId: open } });

  expect((await customerMessage(b.cookie, messageId)).status).toBe(404);
  expect(await (await customerMessage(b.cookie, messageId)).json()).toMatchObject({ code: "CUSTOMER_MESSAGE_NOT_FOUND" });
  expect((await customerMessage(a.cookie, await a.messageWith(failed))).status).toBe(404);
  expect((await customerMessage(a.cookie, "not-a-uuid")).status).toBe(400);
  await systemPrisma.user.update({ where: { id: a.userId }, data: { companyRole: "warehouse_keeper" } });
  expect((await customerMessage(a.cookie, messageId)).status).toBe(403);
});
