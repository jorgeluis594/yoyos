import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { Prisma } from "@prisma/client";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Chat orders server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const fixtures: { companyId: string; userId: string }[] = [];
let numberSeed = 1001 + Math.floor(Math.random() * 1e8);

async function seller() {
  const companyId = randomUUID();
  const email = `chat-orders-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Orders", country: "PE" } }); await seedMainPlaces(); });
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password: "test-password-123" }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password: "test-password-123" }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const run = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  const chat = () => run(async () => {
    const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
    return (await prisma.chat.create({ data: { contactId: contact.id } })).id;
  });
  const message = (chatId: string) => run(async () => {
    const id = randomUUID();
    await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: "incoming", source: "contact", type: "text", text: "hola",
      uploadedByUserId: userId, sentAt: new Date(), receivedAt: new Date() } });
    return id;
  });
  /** An order of the chat with `messageId` as its creating message. */
  const order = (chatId: string, messageId: string, total = 124) => run(async () => {
    const id = randomUUID();
    const number = numberSeed++;
    const createdAt = new Date();
    await prisma.order.create({ data: { branchId: getCompanyId(), id, number: BigInt(number), sellerId: userId, chatId, currency: "PEN", total, itemsTotal: total, createdAt } });
    const variant = [...(await seedProduct({ variants: [{}] })).variantIds][0]!;
    await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId: variant, productName: "Polo", variantAttributes: {}, quantity: BigInt(1), unitPrice: new Prisma.Decimal(total), subtotal: new Prisma.Decimal(total) } });
    await prisma.orderMessage.create({ data: { orderId: id, messageId, createdAt: new Date() } });
    await prisma.orderItemChange.create({ data: { orderId: id, messageId, position: 0, seq: 1, kind: "added", decision: "applied", after: { itemId: randomUUID() } } });
    return { id, number };
  });
  return { cookie, chat, message, order };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await withTenantIsolation(companyId, async () => {
      await prisma.orderItemChange.deleteMany();
      await prisma.orderMessage.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await deleteSeededProducts();
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
    });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const ask = (cookie: string, messageIds: readonly string[]) =>
  fetch(`${base}/api/messages/orders`, { method: "POST", headers: { ...json, cookie }, body: JSON.stringify({ version: 1, messageIds }) });

test("POST /api/messages/orders answers marks and the order in progress with no-store", async () => {
  const s = await seller();
  const chat = await s.chat();
  const message = await s.message(chat);
  const order = await s.order(chat, message);
  const answer = await ask(s.cookie, [message]);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(await answer.json()).toEqual({
    version: 1,
    marks: [{ messageId: message, kind: "created", order: order }],
    orderInProgress: { id: order.id, number: order.number, total: { amount: 124, currency: "PEN" }, paymentStatus: "pending", balanceDue: { amount: 124, currency: "PEN" } },
  });
});

test("POST /api/messages/orders refuses ids of two chats and answers empty for unknown ids", async () => {
  const s = await seller();
  const [a, b] = [await s.message(await s.chat()), await s.message(await s.chat())];
  const two = await ask(s.cookie, [a, b]);
  expect(two.status).toBe(400);
  expect((await two.json()).code).toBe("INVALID_INPUT");
  const unknown = await ask(s.cookie, [randomUUID()]);
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toEqual({ version: 1, marks: [], orderInProgress: null });
});

test("POST /api/messages/orders never returns another company's marks or order", async () => {
  const [a, b] = [await seller(), await seller()];
  const chat = await a.chat();
  const message = await a.message(chat);
  await a.order(chat, message);
  expect(((await (await ask(a.cookie, [message])).json()) as { marks: unknown[] }).marks).toHaveLength(1);
  expect(await (await ask(b.cookie, [message])).json()).toEqual({ version: 1, marks: [], orderInProgress: null });
});

test("POST /api/messages/orders refuses a missing session and malformed bodies", async () => {
  const s = await seller();
  expect((await ask("", [randomUUID()])).status).toBe(401);
  expect((await ask(s.cookie, [])).status).toBe(400);
  expect((await ask(s.cookie, Array.from({ length: 101 }, () => randomUUID()))).status).toBe(400);
  const broken = await fetch(`${base}/api/messages/orders`, { method: "POST", headers: { ...json, cookie: s.cookie }, body: "{" });
  expect(broken.status).toBe(400);
});
