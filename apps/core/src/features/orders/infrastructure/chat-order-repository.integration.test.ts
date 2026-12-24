import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { findChatOrders } from "@core/src/features/orders/application/find-chat-orders";
import { findMessageChats } from "@core/src/features/orders/infrastructure/open-question-repository";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { findOrderInProgress, findOrderMarks } from "@core/src/features/orders/infrastructure/chat-order-repository";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

afterAll(() => systemPrisma.$disconnect());

const companies: string[] = [];
let numberSeed = 1001 + Math.floor(Math.random() * 1e8);
let clock = Date.parse("2026-12-01T10:00:00Z");

async function company() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Chat orders", country: "PE" } });
    await seedMainPlaces();
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
  });
  const run = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  const chat = () => run(async () => {
    const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
    return (await prisma.chat.create({ data: { contactId: contact.id } })).id as ChatId;
  });
  const message = (chatId: string) => run(async () => {
    const id = randomUUID();
    await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: "incoming", source: "contact", type: "text", text: "hola",
      uploadedByUserId: sellerId, sentAt: new Date(), receivedAt: new Date() } });
    return id as ChatMessageId;
  });
  const order = (chatId: string | null, data: { completed?: boolean; cancelled?: boolean; total?: number; paid?: number; createdAt?: Date } = {}) => run(async () => {
    const id = randomUUID();
    const total = data.total ?? 124;
    const clockOf = data.createdAt?.getTime() ?? (clock += 60_000);
    await prisma.order.create({ data: { branchId: getCompanyId(), id, number: BigInt(numberSeed++), sellerId, chatId, currency: "PEN", total, itemsTotal: total, createdAt: new Date(clockOf),
      cancelled: data.cancelled ?? false, cancelledAt: data.cancelled ? new Date() : null, completedAt: data.completed ? new Date() : null } });
    const variant = [...(await seedProduct({ variants: [{}] })).variantIds][0]!;
    await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: new Date(clockOf), variantId: variant, productName: "Polo", variantAttributes: {}, quantity: BigInt(1), unitPrice: new Prisma.Decimal(total), subtotal: new Prisma.Decimal(total) } });
    if (data.paid) await prisma.payment.create({ data: { id: randomUUID(), orderId: id, status: "confirmed", amount: new Prisma.Decimal(data.paid), currency: "PEN", method: "bank_transfer",
      data: { confirmedAt: "2026-12-01T10:00:00.000Z", confirmedBy: { kind: "seller", userId: sellerId }, evidence: { kind: "manual" } } } });
    return id;
  });
  /** The message is recorded on the order; `seq` is the order's change sequence and `changes` the item-change rows the message wrote. */
  const touch = (orderId: string, messageId: string, seq: number | null, options: { undone?: boolean; kind?: "added" | "mentioned_price_set" } = {}) => run(async () => {
    await prisma.orderMessage.create({ data: { orderId, messageId, createdAt: new Date(), undoneAt: options.undone ? new Date() : null, undoneById: options.undone ? sellerId : null } });
    if (seq !== null) await prisma.orderItemChange.create({ data: { orderId, messageId, position: 0, seq, kind: options.kind ?? "added", decision: "applied", after: { itemId: randomUUID() } } });
  });
  return { companyId, run, chat, message, order, touch };
}

afterAll(async () => {
  for (const companyId of companies) {
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany();
      await prisma.orderItemChange.deleteMany();
      await prisma.orderMessage.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await deleteSeededProducts();
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

/** Marks of the messages, as `kind number` strings keyed by message. */
async function marksOf(c: Awaited<ReturnType<typeof company>>, ids: readonly ChatMessageId[]) {
  const marks = await c.run(() => findOrderMarks(ids));
  if (!marks.success) throw new Error("marks failed");
  return Object.fromEntries(marks.data.map((mark) => [mark.messageId, `${mark.kind}:${mark.orderId}`]));
}

test("marks the message that created a chat order as created and a later item change as changed", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, b] = [await c.message(chat), await c.message(chat)];
  const orderId = await c.order(chat);
  await c.touch(orderId, a, 1);
  await c.touch(orderId, b, 2);
  expect(await marksOf(c, [a, b])).toEqual({ [a]: `created:${orderId}`, [b]: `changed:${orderId}` });
});

test("gives no mark to a message that only touched a pending", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, pendingOnly] = [await c.message(chat), await c.message(chat)];
  const orderId = await c.order(chat);
  await c.touch(orderId, a, 1);
  await c.touch(orderId, pendingOnly, null);
  expect(await marksOf(c, [a, pendingOnly])).toEqual({ [a]: `created:${orderId}` });
});

test("drops the mark of an undone message and keeps the creating message's mark", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, b] = [await c.message(chat), await c.message(chat)];
  const orderId = await c.order(chat);
  await c.touch(orderId, a, 1);
  await c.touch(orderId, b, 2, { undone: true });
  expect(await marksOf(c, [a, b])).toEqual({ [a]: `created:${orderId}` });
});

test("marks the next message as changed when the creating message was undone", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, b] = [await c.message(chat), await c.message(chat)];
  const orderId = await c.order(chat);
  await c.touch(orderId, a, 1, { undone: true });
  await c.touch(orderId, b, 2);
  expect(await marksOf(c, [a, b])).toEqual({ [b]: `changed:${orderId}` });
});

test("marks a message that only set a mentioned price as changed", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, b] = [await c.message(chat), await c.message(chat)];
  const orderId = await c.order(chat);
  await c.touch(orderId, a, 1);
  await c.touch(orderId, b, 2, { kind: "mentioned_price_set" });
  expect((await marksOf(c, [b]))[b]).toBe(`changed:${orderId}`);
});

test("marks the message that wrote the order's lowest item change seq as created after a later message superseded its rows", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, b] = [await c.message(chat), await c.message(chat)];
  const orderId = await c.order(chat);
  await c.touch(orderId, a, 1);
  await c.touch(orderId, b, 2);
  await c.run(async () => { await prisma.orderItemChange.updateMany({ where: { messageId: a }, data: { supersededById: randomUUID() } }); });
  expect(await marksOf(c, [a, b])).toEqual({ [a]: `created:${orderId}`, [b]: `changed:${orderId}` });
});

test("keeps marks of completed and cancelled orders", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a, b] = [await c.message(chat), await c.message(chat)];
  const [done, cancelled] = [await c.order(chat, { completed: true }), await c.order(chat, { cancelled: true })];
  await c.touch(done, a, 1);
  await c.touch(cancelled, b, 1);
  expect(await marksOf(c, [a, b])).toEqual({ [a]: `created:${done}`, [b]: `created:${cancelled}` });
});

test("returns the most recently created order in progress when the chat has two", async () => {
  const c = await company();
  const chat = await c.chat();
  const older = await c.order(chat, { paid: 100, total: 100 });
  const newer = await c.order(chat, { total: 124 });
  const found = await c.run(() => findOrderInProgress(chat));
  expect(found.success && found.data?.id).toBe(newer);
  expect(older).not.toBe(newer);
});

test("returns no order in progress when the chat's orders are completed or cancelled", async () => {
  const c = await company();
  const chat = await c.chat();
  await c.order(chat, { completed: true });
  await c.order(chat, { cancelled: true });
  expect(await c.run(() => findOrderInProgress(chat))).toEqual({ success: true, data: null });
});

test("keeps a paid but not completed order in progress and falls back to it when the newer one is completed", async () => {
  const c = await company();
  const chat = await c.chat();
  const [a] = [await c.message(chat)];
  const paid = await c.order(chat, { paid: 80, total: 80 });
  const newer = await c.order(chat, { total: 124 });
  await c.touch(paid, a, 1);
  const first = await c.run(() => findChatOrders([a], { findMessageChats, findOrderMarks, findOrderInProgress }));
  expect(first.success && first.data.orderInProgress).toMatchObject({ order: { id: newer, total: { amount: 124 } }, payment: { status: "pending", balanceDue: { amount: 124 } } });
  await c.run(async () => { await prisma.order.update({ where: { id: newer }, data: { completedAt: new Date() } }); });
  const second = await c.run(() => findChatOrders([a], { findMessageChats, findOrderMarks, findOrderInProgress }));
  expect(second.success && second.data.orderInProgress).toMatchObject({ order: { id: paid }, payment: { status: "paid", balanceDue: { amount: 0 } } });
  await c.run(async () => { await prisma.order.update({ where: { id: paid }, data: { completedAt: new Date() } }); });
  const third = await c.run(() => findChatOrders([a], { findMessageChats, findOrderMarks, findOrderInProgress }));
  expect(third.success && third.data).toMatchObject({ orderInProgress: null, marks: [{ messageId: a, kind: "created" }] });
});

test("never returns a manual order of the same customer as in progress", async () => {
  const c = await company();
  const chat = await c.chat();
  await c.order(null);
  expect(await c.run(() => findOrderInProgress(chat))).toEqual({ success: true, data: null });
});

test("never returns another company's marks or order", async () => {
  const [a, b] = [await company(), await company()];
  const chat = await a.chat();
  const message = await a.message(chat);
  const orderId = await a.order(chat);
  await a.touch(orderId, message, 1);
  expect(await marksOf(a, [message])).toEqual({ [message]: `created:${orderId}` });
  expect(await marksOf(b, [message])).toEqual({});
  expect(await b.run(() => findOrderInProgress(chat))).toEqual({ success: true, data: null });
});
