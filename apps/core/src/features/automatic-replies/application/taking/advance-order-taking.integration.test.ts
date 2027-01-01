import { randomUUID } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { chatRepliesWith } from "@core/src/composition/event-handlers";
import { emptyTakenData, type TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { orders } from "@core/src/features/orders/composition";
import { saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { createTestCompany, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { simulatedReplySender } from "@core/tests/support/simulated-reply-sender";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

// No AI in tests: the writer answers that it is unavailable, so every text is the fixed one.
vi.hoisted(() => { delete process.env.OPENAI_API_KEY; });

const minute = 60_000;
const day = 24 * 60 * minute;
const district = "040103";
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const companies: CompanyId[] = [];

afterEach(async () => {
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => await prisma.orderTaking.updateMany({ data: { dueAt: null } }));
});

const given: TakenData = { ...emptyTakenData, buyerName: "Ana Torres" as never, address: "Av. Cayma 412", place: { district: "Cayma", province: null } };

/** A store that delivers to Cayma for S/ 8.00, a polo of S/ 35.00 and a chat handed over to take its order. */
async function fixture() {
  const companyId = randomUUID() as CompanyId;
  const userId = randomUUID() as UserId;
  const contactId = randomUUID();
  const chatId = randomUUID() as ChatId;
  const variantId = randomUUID();
  const start = Date.now() + minute;
  let now = start;
  companies.push(companyId);
  const run = <T,>(work: () => PromiseLike<T>): Promise<T> => withTenantIsolation(companyId, async () => await work());
  const seller = { companyId, userId };
  const polo = await run(async () => {
    await createTestCompany({ data: { id: companyId, name: "Taking", country: "PE", catalogSubdomain: `taking-${companyId.slice(0, 8)}` } });
    await systemPrisma.user.create({ data: { id: userId, name: "Seller", email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    const seeded = await seedProduct({ name: "Polo", variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 35, stock: 20n }] });
    expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: true }, agency: { enabled: false }, store: { enabled: false, pickupPoint: null } }, seller)).success).toBe(true);
    const zones = await deliverySettings.saveZones({ expectedVersion: 1, zones: [{ kind: "new", name: "Arequipa", enabled: true, districtCodes: [district], options: [
      { kind: "new", method: "home", name: "Delivery", enabled: true, price: pen(8), deliveryPayment: "prepaid", extraFee: null }] }] }, seller);
    expect(zones.success).toBe(true);
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: `${contactId}@lid`, whatsappLid: `${contactId}-2@lid` } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
    await prisma.automaticReplySettings.create({ data: { mode: "takes_order", keyword: "yoyos", switchedOnAt: new Date(start - day) } });
    return seeded;
  });
  const { sender, sent } = simulatedReplySender();
  const replies = chatRepliesWith({ sender, writeReply: async () => err({ code: "WRITER_UNAVAILABLE", message: "No AI in tests" }), clock: () => new Date(now) });

  const message = (direction: "incoming" | "outgoing", at: Date) => run(async () => {
    const id = randomUUID();
    await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction, source: direction === "incoming" ? "contact" : "seller",
      type: "text", text: "hola", uploadedByUserId: userId, sentAt: at, receivedAt: at } });
    return id;
  });
  await message("incoming", new Date(start - 10 * minute));
  const handover = await message("outgoing", new Date(start - 5 * minute));

  async function order() {
    return run(async () => {
      const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: randomUUID() as OrderId,
        items: [{ variantId: variantId as VariantId, quantity: 1 as PositiveInteger }] }, seller);
      if (!created.success) throw new Error(created.error.message);
      await prisma.orderBuyer.create({ data: { orderId: created.data.id, contactId, phone: "+51987654321" } });
      await prisma.order.update({ where: { id: created.data.id }, data: { chatId, checkoutEnabledAt: null } });
      return created.data.id;
    });
  }
  const taking = (data: Readonly<{ orderId: string | null; data?: TakenData; handedOverAt?: Date; returnedAt?: Date }>) => run(() => prisma.orderTaking.create({ data: {
    id: randomUUID(), chatId, contactId, handoverMessageId: handover, handedOverAt: new Date(start - 5 * minute), dueAt: new Date(start), ...data, data: (data.data ?? given) as object } }));
  /** A polo without its size chosen yet. */
  const pending = (lastChangedAt: Date) => run(() => withinTransaction(async () => {
    const id = randomUUID() as ChatPendingId;
    const messageId = await prisma.chatMessage.findFirstOrThrow({ where: { chatId, direction: "incoming" } });
    return saveChatPendings(chatId, { readyRemembered: false, pendings: [{ id, subject: { kind: "variant", productId: polo.productId as ProductId }, known: {},
      quantity: 1 as PositiveInteger, price: null, order: null, lastChangedAt, sourceMessageId: messageId.id as never, requestId: id, doubt: null, pointSince: lastChangedAt, acknowledgedAt: null }] });
  }));

  return {
    sent, order, taking, pending,
    advance: async () => {
      const advanced = await replies.advanceTaking({ companyId, chatId }, { signal: new AbortController().signal, attempt: 1, lastAttempt: false });
      expect(advanced.success).toBe(true);
    },
    after: (elapsed: number) => { now = start + elapsed; },
    takings: () => run(() => prisma.orderTaking.findMany()),
    orderOf: (id: string) => run(() => prisma.order.findFirstOrThrow({ where: { id } })),
    messages: () => run(() => prisma.buyerReply.findMany()),
    handOverAgain: () => run(() => prisma.orderTaking.updateMany({ data: { handedOverAt: new Date(now), dueAt: new Date(now) } })),
  };
}

test("a taking with everything saves the delivery and sends the total once", async () => {
  const f = await fixture();
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.advance();
  await f.advance();

  expect(f.sent).toHaveLength(1);
  expect(JSON.stringify(f.sent)).toContain("43.00");
  expect(await f.orderOf(orderId)).toMatchObject({ delivery: { method: "home" } });
  expect((await f.takings())[0]!.data).toMatchObject({ buyerName: null, address: null, place: null });
  expect(await f.messages()).toMatchObject([{ purpose: "total", state: "sent" }]);
});

test("a new handover after the option returns continues with the messages used", async () => {
  const f = await fixture();
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.advance();
  f.after(30 * minute);
  await f.handOverAgain();
  await f.advance();

  expect(f.sent).toHaveLength(1);
});

test("a returned taking whose product the seller completes saves its data and writes nothing", async () => {
  const f = await fixture();
  const orderId = await f.order();
  await f.taking({ orderId, returnedAt: new Date() });
  await f.advance();

  expect(f.sent).toEqual([]);
  expect(await f.orderOf(orderId)).toMatchObject({ delivery: { method: "home" } });
});

test("a declined product keeps the data until it can no longer be undone", async () => {
  const f = await fixture();
  await f.taking({ orderId: null, handedOverAt: new Date(Date.now() - 8 * day) });
  await f.pending(new Date(Date.now() - day));
  await f.advance();

  expect(await f.takings()).toMatchObject([{ finishedAt: null, data: { buyerName: "Ana Torres" } }]);
});

test("a taking without an order whose products expire is finished without data and keeps its messages", async () => {
  const f = await fixture();
  await f.taking({ orderId: null, handedOverAt: new Date(Date.now() - 10 * day) });
  await f.pending(new Date(Date.now() - 9 * day));
  await f.advance();

  const [finished] = await f.takings();
  expect(finished!.finishedAt).not.toBeNull();
  expect(finished!.data).toMatchObject({ buyerName: null, address: null });
  expect(await f.messages()).toEqual([]);
});

