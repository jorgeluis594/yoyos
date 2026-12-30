import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { automaticRepliesHeader, chatRepliesResponseSchema } from "@shared/contracts/automatic-replies";
import { app } from "@core/src/app";
import { getCompanyId, prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { adminSql } from "@core/tests/support/admin-sql";
import { createTestCompany, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { seedMainPlaces } from "@core/tests/support/main-places";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Replies server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const fixtures: { companyId: string; userId: string }[] = [];
const question = { language: "es", kind: "which_variant", product: "Polo básico", attribute: "Talla", values: ["S", "M"] } as const;
const at = (minute: number) => new Date(Date.UTC(2026, 9, 31, 15, minute));

async function business(feature = true) {
  const companyId = randomUUID();
  const email = `replies-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Replies", country: "PE" } }); await seedMainPlaces(); });
  if (feature) await adminSql('INSERT INTO "BusinessFeature" ("companyId", "feature", "switchedOnAt") VALUES ($1::uuid, $2, now())', [companyId, "automatic_replies"]);
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const run = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, work);

  const chat = () => run(async () => {
    const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
    return (await prisma.chat.create({ data: { contactId: contact.id } })).id;
  });
  const message = (chatId: string, minute: number, outcomes?: object[]) => run(async () => {
    const messageId = randomUUID();
    await prisma.chatMessage.create({ data: { id: messageId, chatId, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: "incoming",
      source: "contact", type: "text", text: "hola", uploadedByUserId: userId, sentAt: at(minute), receivedAt: at(minute) } });
    if (outcomes) await prisma.chatMessageOutcome.create({ data: { messageId, outcomes, createdAt: at(minute) } });
    return messageId;
  });
  const reply = (chatId: string, messageId: string, state: "saved" | "sent" | "not_sent" | "in_doubt" | "cancelled", pendingId: string | null = null) => run(async () => {
    const content = { language: "es", changes: [], unavailable: [], stillMissing: [], complete: null,
      question: pendingId ? { kind: "options", pendingId, quantity: 1, product: "Polo básico", options: [{ name: "Talla", values: ["S", "M"] }] } : null };
    await prisma.buyerReply.create({ data: { id: randomUUID(), messageId, chatId, content, text: `Reply ${state}`, writtenBy: "fixed", state,
      reason: state === "not_sent" ? "out_of_stock" : state === "cancelled" ? "superseded" : null, sentAt: state === "sent" ? at(30) : null,
      externalMessageId: state === "sent" ? `out-${messageId}` : null, createdAt: at(29) } });
  });
  return { companyId, userId, cookie, run, chat, message, reply };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await adminSql('DELETE FROM "BusinessFeature" WHERE "companyId" = $1::uuid', [companyId]);
    await withTenantIsolation(companyId, async () => {
      await prisma.buyerReply.deleteMany();
      await prisma.chatPendings.deleteMany();
      await prisma.chatMessageOutcome.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
    });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const post = (path: string, cookie: string, messageIds: readonly string[], header = false) => fetch(`${base}/api/messages/${path}`, { method: "POST",
  headers: { ...json, cookie, ...header ? { [automaticRepliesHeader]: "1" } : {} }, body: JSON.stringify({ version: 1, messageIds }) });

test("the replies of the asked messages are told with their state, and a cancelled one is not", async () => {
  const s = await business();
  const states = ["saved", "sent", "not_sent", "in_doubt", "cancelled"] as const;
  const ids: string[] = [];
  for (const state of states) {
    const chatId = await s.chat();
    const messageId = await s.message(chatId, 1);
    await s.reply(chatId, messageId, state);
    ids.push(messageId);
  }

  const answer = await post("replies", s.cookie, [...ids, randomUUID()]);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  const { replies } = chatRepliesResponseSchema.parse(await answer.json());
  const byMessage = new Map(replies.map((reply) => [reply.messageId, [reply.state, reply.reason, reply.at]]));
  expect(replies).toHaveLength(4);
  expect(ids.map((id) => byMessage.get(id))).toEqual([
    ["sending", null, at(29).toISOString()], ["sent", null, at(30).toISOString()], ["not_sent", "out_of_stock", at(29).toISOString()], ["in_doubt", null, at(29).toISOString()], undefined,
  ]);

  const other = await business();
  expect(await (await post("replies", other.cookie, ids)).json()).toEqual({ version: 1, replies: [] });
});

test("the replies endpoint requires the feature and its permission", async () => {
  const off = await business(false);
  const refused = await post("replies", off.cookie, [randomUUID()]);
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: "FEATURE_OFF" });
  expect((await post("replies", "", [randomUUID()])).status).toBe(401);

  const on = await business();
  expect((await post("replies", on.cookie, [])).status).toBe(400);
  expect((await post("replies", on.cookie, Array.from({ length: 101 }, () => randomUUID()))).status).toBe(400);
});

test("a client without the header gets the questions, pendings and review of today after a reply was sent", async () => {
  const s = await business();
  const chatId = await s.chat();
  const [productId, variantId, pendingId, orderId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const messageId = await s.message(chatId, 1, [{ kind: "pending_created", pendingId }, { kind: "questions", questions: [question] }]);
  const since = new Date().toISOString();
  const orderCreatedAt = new Date();
  await s.run(async () => {
    await seedProduct({ id: productId, name: "Polo básico", qrCode: productId, variants: [{ id: variantId, attributes: { talla: "S" }, sku: variantId, salePrice: 10, stock: 5, qrCode: variantId }] });
    await prisma.order.create({ data: { branchId: getCompanyId(), id: orderId, number: 1001n, sellerId: s.userId, chatId, currency: "PEN", total: 10, itemsTotal: 10, createdAt: orderCreatedAt } });
    await prisma.orderItem.create({ data: { orderId, orderCreatedAt, variantId, productName: "Polo básico", variantAttributes: {}, quantity: 1n, unitPrice: 10, subtotal: 10 } });
    await prisma.chatPendings.create({ data: { chatId, readyRemembered: false, updatedAt: new Date(), pendings: [{ id: pendingId, subject: { kind: "variant", productId }, known: {}, quantity: 1,
      price: null, order: { orderId, attachedAt: since }, lastChangedAt: since, sourceMessageId: messageId, requestId: pendingId, doubt: null, pointSince: since, acknowledgedAt: null }] } });
  });
  await s.reply(chatId, messageId, "sent", pendingId);

  const marks = async (header: boolean) => {
    const questions = await (await post("questions", s.cookie, [messageId], header)).json() as { messages: { points: { askedByYoyos?: true }[] }[] };
    const pendings = await (await post("pendings", s.cookie, [messageId], header)).json() as { current: { askedByYoyos?: true } };
    const review = await (await fetch(`${base}/api/orders/${orderId}/review`, { headers: { cookie: s.cookie, ...header ? { [automaticRepliesHeader]: "1" } : {} } })).json() as { points: { askedByYoyos?: true }[] };
    return [questions.messages[0]!.points[0]!.askedByYoyos, pendings.current.askedByYoyos, review.points[0]!.askedByYoyos];
  };
  expect(await marks(true)).toEqual([true, true, true]);
  expect(await marks(false)).toEqual([undefined, undefined, undefined]);

  // The buyer writes again: the four places offer the question once more.
  await s.message(chatId, 40);
  expect(await marks(true)).toEqual([undefined, undefined, undefined]);
});

test("a reply that was not sent marks nothing", async () => {
  const s = await business();
  const chatId = await s.chat();
  const pendingId = randomUUID();
  const messageId = await s.message(chatId, 1, [{ kind: "pending_created", pendingId }, { kind: "questions", questions: [question] }]);
  await s.run(async () => {
    const now = new Date().toISOString();
    await prisma.chatPendings.create({ data: { chatId, readyRemembered: false, updatedAt: new Date(), pendings: [{ id: pendingId, subject: { kind: "variant", productId: randomUUID() }, known: {}, quantity: 1,
      price: null, order: null, lastChangedAt: now, sourceMessageId: messageId, requestId: pendingId, doubt: null, pointSince: now, acknowledgedAt: null }] } });
  });
  await s.reply(chatId, messageId, "not_sent", pendingId);
  const answer = await (await post("questions", s.cookie, [messageId], true)).json() as { messages: { points: object[] }[] };
  expect(answer.messages[0]!.points[0]).not.toHaveProperty("askedByYoyos");
});
