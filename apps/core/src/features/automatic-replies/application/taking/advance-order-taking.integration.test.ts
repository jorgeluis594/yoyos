import { randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, onTestFinished, test, vi } from "vitest";
import { err } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { chatRepliesWith } from "@core/src/composition/event-handlers";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { emptyTakenData, type TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { takeDueTakings } from "@core/src/features/automatic-replies/infrastructure/taking-repository";
import { deleteAgencies, deleteCouriers, insertAgency, insertCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { findLastIncomingMessageId } from "@core/src/features/chats/composition";
import { orders, takenOrders } from "@core/src/features/orders/composition";
import { log } from "@core/src/shared/infrastructure/logger";
import { saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { createTestCompany, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { simulatedReplySender, type ScriptedAnswer } from "@core/tests/support/simulated-reply-sender";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { salesCalendarDay } from "@shared/orders-date";
import { touchTakings } from "@core/src/features/automatic-replies/taking-composition";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

// No AI in tests: the writer answers that it is unavailable, so every text is the fixed one.
vi.hoisted(() => { delete process.env.OPENAI_API_KEY; });

const minute = 60_000;
const day = 24 * 60 * minute;
const district = "040103";
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const companies: CompanyId[] = [];
const couriers: Readonly<{ companyId: CompanyId; courierId: string }>[] = [];

afterEach(async () => {
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => await prisma.orderTaking.updateMany({ data: { dueAt: null } }));
});

afterAll(async () => {
  for (const { companyId } of couriers) await withTenantIsolation(companyId, async () => {
    await prisma.deliveryOptionAgency.deleteMany();
    // Its quoted rates keep the option, which only lets go of the courier.
    await prisma.deliveryOption.updateMany({ data: { courierId: null } });
    await prisma.companyCourier.deleteMany();
  });
  await deleteCouriers(couriers.map(({ courierId }) => courierId));
});

type Store = Readonly<{ delivery?: "one_home" | "two_homes" | "agencies" | "shared_agencies"; script?: readonly ScriptedAnswer[]; onWrite?: () => void; stock?: bigint; beforeAnswer?: () => Promise<void> }>;

const given: TakenData = { ...emptyTakenData, buyerName: "Ana Torres" as never, address: "Av. Cayma 412", place: { district: "Cayma", province: null } };

/** A store that delivers to Cayma for S/ 8.00, a polo of S/ 35.00 and a chat handed over to take its order. */
async function fixture({ delivery = "one_home", script = [], onWrite, stock = 20n, beforeAnswer }: Store = {}) {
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
    const seeded = await seedProduct({ name: "Polo", variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 35, stock }] });
    const byAgency = delivery === "agencies" || delivery === "shared_agencies";
    expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: !byAgency }, agency: { enabled: byAgency }, store: { enabled: false, pickupPoint: null } }, seller)).success).toBe(true);
    const home = (name: string, price: number) => ({ kind: "new" as const, method: "home" as const, name, enabled: true, price: pen(price), deliveryPayment: "prepaid" as const, extraFee: null });
    let options: readonly unknown[] = delivery === "two_homes" ? [home("Delivery", 8), home("Express", 15)] : [home("Delivery", 8)];
    if (byAgency) {
      const courierId = await insertCourier(`Courier ${companyId.slice(0, 8)}`);
      couriers.push({ companyId, courierId });
      const agencyIds = [await insertAgency({ courierId, name: "Shalom Plaza", districtCode: district }), await insertAgency({ courierId, name: "Shalom Puente", districtCode: district })];
      const byCourier = (name: string, price: number) => ({ kind: "new", method: "agency", name, enabled: true, price: pen(price), deliveryPayment: "prepaid", extraFee: null, agencyIds });
      options = delivery === "shared_agencies" ? [byCourier("Agencia", 10), byCourier("Agencia rápida", 11)] : [byCourier("Agencia", 8)];
    }
    const zones = await deliverySettings.saveZones({ expectedVersion: 1, zones: [{ kind: "new", name: "Arequipa", enabled: true, districtCodes: [district],
      options: options as never }] }, seller);
    expect(zones.success).toBe(true);
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: `${contactId}@lid`, whatsappLid: `${contactId}-2@lid` } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
    await prisma.automaticReplySettings.create({ data: { mode: "takes_order", keyword: "yoyos", switchedOnAt: new Date(start - day) } });
    return seeded;
  });
  const { sender, sent } = simulatedReplySender(script, beforeAnswer);
  const replies = chatRepliesWith({ sender, writeReply: async () => {
    onWrite?.();
    return err({ code: "WRITER_UNAVAILABLE", message: "No AI in tests" });
  }, clock: () => new Date(now) });

  const message = (direction: "incoming" | "outgoing", at: Date, text = "hola") => run(async () => {
    const id = randomUUID();
    await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction, source: direction === "incoming" ? "contact" : "seller",
      type: "text", text, uploadedByUserId: userId, sentAt: at, receivedAt: at } });
    return id;
  });
  /** A voice note, as the provider brings it: only stored. */
  const audio = (direction: "incoming" | "outgoing") => run(async () => {
    const id = randomUUID();
    await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction, source: direction === "incoming" ? "contact" : "seller",
      type: "audio", audioMediaId: `media-${id}`, sentAt: new Date(now), receivedAt: new Date(now) } });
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

  const pay = (orderId: string, amount: number) => run(async () => expect(await orders.registerPayment({ orderId: orderId as OrderId, paymentId: randomUUID() as PaymentId,
    amount: pen(amount), choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, seller)).toMatchObject({ success: true }));

  return {
    sent, order, taking, pending, run, seller, chatId, pay,
    clock: () => new Date(now),
    says: (direction: "incoming" | "outgoing", text: string) => message(direction, new Date(now), text),
    audio,
    giveUp: async () => expect((await replies.giveUp({ companyId, chatId }, "RETRIES_EXHAUSTED")).success).toBe(true),
    fails: async () => expect((await replies.advanceTaking({ companyId, chatId }, { signal: new AbortController().signal, attempt: 1, lastAttempt: true })).success).toBe(false),
    notices: (kind: string) => run(async () => await prisma.teamNotice.findMany({ where: { kind } })),
    quotations: () => run(() => prisma.quotation.count()),
    change: (data: Partial<TakenData>) => run(async () => {
      const current = await prisma.orderTaking.findFirstOrThrow();
      await prisma.orderTaking.updateMany({ data: { data: { ...(current.data as object), ...data } as object, dueAt: new Date(now) } });
    }),
    stop: () => run(() => prisma.automaticReplySettings.updateMany({ data: { switchedOnAt: new Date(now) } })),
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
  f.after(10 * minute);
  await f.stop();
  await f.advance();
  f.after(30 * minute);
  await f.handOverAgain();
  await f.advance();

  expect(f.sent).toHaveLength(1);
  expect(await f.messages()).toHaveLength(1);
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


test("what the buyer gives while the order is being saved stays", async () => {
  const f = await fixture();
  const orderId = await f.order();
  await f.taking({ orderId });
  const save = takenOrders.saveTakenDetails;
  const spy = vi.spyOn(takenOrders, "saveTakenDetails").mockImplementationOnce(async (input, access) => {
    const saved = await save(input, access);
    await f.change({ address: "Jr. Nuevo 1" });
    return saved;
  });
  await f.advance();
  spy.mockRestore();

  expect((await f.takings())[0]!.data).toMatchObject({ address: "Jr. Nuevo 1", buyerName: null, place: null });
});

test("one quote serves the run that saves and writes, and none is asked while it rests", async () => {
  const f = await fixture();
  await f.taking({ orderId: await f.order() });
  await f.advance();
  expect(await f.quotations()).toBe(1);

  f.after(minute);
  await f.advance();
  expect(await f.quotations()).toBe(1);
});

test("a touched row with a changed price saves no delivery, says the new total and then saves", async () => {
  const f = await fixture({ delivery: "two_homes" });
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.advance();
  const [list] = await f.messages();
  const [first] = list!.options as Readonly<{ optionId: string }>[];

  await f.run(() => prisma.deliveryOption.updateMany({ where: { id: first!.optionId }, data: { priceAmount: 10 } }));
  f.after(minute);
  await f.change({ chosen: { optionId: first!.optionId as never, agencyId: null, replyId: list!.id } });
  await f.advance();
  expect(await f.orderOf(orderId)).toMatchObject({ delivery: null });
  expect(f.sent.at(-1)!.text).toContain("45.00");

  await f.advance();
  expect(await f.orderOf(orderId)).toMatchObject({ delivery: { method: "home" } });
  expect(f.sent).toHaveLength(2);
});

test("the agency list goes from the message to the saved agency", async () => {
  const f = await fixture({ delivery: "agencies" });
  const orderId = await f.order();
  await f.taking({ orderId, data: { ...given, address: null, document: "45678901" } });
  await f.advance();
  expect(f.sent[0]!.message).toMatchObject({ kind: "list", rows: [{ title: "Shalom Plaza" }, { title: "Shalom Puente" }] });

  const [list] = await f.messages();
  const [, second] = list!.options as Readonly<{ optionId: string; agencyId: string }>[];
  f.after(minute);
  await f.change({ chosen: { optionId: second!.optionId as never, agencyId: second!.agencyId as never, replyId: list!.id } });
  await f.advance();

  expect(await f.orderOf(orderId)).toMatchObject({ delivery: { method: "agency", agency: { id: second!.agencyId } } });
  expect(f.sent).toHaveLength(1);
});

test("the copy of a message in doubt stops nothing, and a message of the seller does", async () => {
  const f = await fixture({ script: [{ kind: "in_doubt" }] });
  await f.taking({ orderId: await f.order(), data: { ...given, address: null } });
  await f.advance();
  await f.says("outgoing", f.sent[0]!.text);
  f.after(3 * minute);
  await f.change({ address: "Av. Cayma 412" });
  await f.advance();
  expect(f.sent).toHaveLength(2);

  const other = await fixture();
  await other.taking({ orderId: await other.order() });
  other.after(minute);
  await other.says("outgoing", "gracias, ya te atiendo");
  await other.advance();
  expect(other.sent).toEqual([]);
});

test("a due taking without an order moves ahead and, given up, waits a product's life", async () => {
  const f = await fixture();
  await f.taking({ orderId: null });
  const later = new Date(f.clock().getTime() + minute);
  const taken = await f.run(() => takeDueTakings(f.clock(), later, 50));
  expect(taken).toEqual({ success: true, data: [f.chatId] });
  expect((await f.takings())[0]!.dueAt).toEqual(later);

  await f.giveUp();
  expect((await f.takings())[0]!.dueAt!.getTime()).toBeGreaterThan(f.clock().getTime() + day);
});

/** Every quote is refused for good, so every retry of the run fails. */
const refusedQuotes = () => vi.spyOn(deliverySettings, "quoteForChat").mockResolvedValue(err({ code: "INVALID_QUOTED_TOTAL", message: "Refused" }));

test("giving a chat up tells the seller once of a due taking that has no saved message", async () => {
  const f = await fixture();
  await f.taking({ orderId: await f.order() });
  const spy = refusedQuotes();
  await f.fails();
  await f.giveUp();
  await f.giveUp();
  spy.mockRestore();

  expect(await f.notices("message_not_sent")).toHaveLength(1);
});

test("giving a chat up says nothing of a returned taking", async () => {
  const f = await fixture();
  await f.taking({ orderId: await f.order(), returnedAt: new Date(f.clock().getTime() - minute) });
  const spy = refusedQuotes();
  await f.fails();
  await f.giveUp();
  spy.mockRestore();

  expect(await f.notices("message_not_sent")).toEqual([]);
});

test("a message ended at the last look as not sent is logged as settled", async () => {
  // The buyer's 24 hours end while the message is being written.
  const f = await fixture({ onWrite: () => f.after(25 * 60 * minute) });
  await f.taking({ orderId: await f.order() });
  const warn = vi.spyOn(log, "warn");
  await f.advance();
  const settled = warn.mock.calls.map(([fields]) => fields as unknown as Readonly<{ event: string; state: string; reason?: string }>).filter(({ event }) => event === "buyer_reply_settled");
  warn.mockRestore();

  expect(settled).toMatchObject([{ state: "not_sent", reason: "window_closed" }]);
});

test("a message a user uploaded is not the buyer's last one", async () => {
  const f = await fixture();
  const last = await f.run(() => prisma.chatMessage.findFirstOrThrow({ where: { chatId: f.chatId, direction: "incoming" } }));
  await f.run(() => prisma.chatMessage.updateMany({ where: { id: last.id }, data: { uploadedByUserId: null } }));
  f.after(minute);
  await f.says("incoming", "uploaded from the web");

  expect(await f.run(() => findLastIncomingMessageId(f.chatId))).toEqual({ success: true, data: last.id });
});

test("a seller's audio while Yoyos has the chat neither takes it back nor stops the message", async () => {
  const f = await fixture();
  await f.taking({ orderId: await f.order() });
  f.after(minute);
  await f.audio("outgoing");
  await f.advance();

  expect(f.sent).toHaveLength(1);
  expect(await f.takings()).toMatchObject([{ returnedAt: null }]);
});

test("a buyer's audio starts no message and is not their last one, alone or between two texts", async () => {
  const f = await fixture();
  await f.taking({ orderId: await f.order() });
  await f.advance();
  expect(f.sent).toHaveLength(1);
  // `says` writes an upload by a user; these two come from the buyer.
  const fromBuyer = async (text: string) => {
    const id = await f.says("incoming", text);
    await f.run(() => prisma.chatMessage.updateMany({ where: { id }, data: { uploadedByUserId: null } }));
    return id;
  };
  f.after(minute);
  const first = await fromBuyer("ya te pago");
  await f.audio("incoming");
  await f.advance();

  expect(f.sent).toHaveLength(1);
  expect(await f.run(() => findLastIncomingMessageId(f.chatId))).toEqual({ success: true, data: first });
  f.after(2 * minute);
  const second = await fromBuyer("en un rato");
  await f.advance();
  expect(f.sent).toHaveLength(1);
  expect(await f.run(() => findLastIncomingMessageId(f.chatId))).toEqual({ success: true, data: second });
  expect(await f.takings()).toMatchObject([{ returnedAt: null }]);
});

/** A list of two home options, the first at S/ 10.00, and what happens before the buyer touches it once it costs S/ 12.00. */
async function touchedAfterRaise(given: Readonly<{ captureFirst?: boolean; then?: "capture" | "capture_and_return" }>) {
  const f = await fixture({ delivery: "two_homes" });
  const orderId = await f.order();
  await f.taking({ orderId });
  const price = (priceAmount: number) => f.run(() => prisma.deliveryOption.updateMany({ where: { name: "Delivery" }, data: { priceAmount } }));
  await price(10);
  const capture = () => f.run(() => prisma.orderTaking.updateMany({ data: { captureWithoutOrderAt: f.clock() } }));
  if (given.captureFirst) await capture();
  await f.advance();
  const [list] = await f.messages();
  const [first] = list!.options as Readonly<{ optionId: string }>[];
  await price(12);
  f.after(minute);
  if (given.then) await capture();
  if (given.then === "capture_and_return") await f.run(() => prisma.orderTaking.updateMany({ data: { returnedAt: f.clock() } }));
  await f.change({ chosen: { optionId: first!.optionId as never, agencyId: null, replyId: list!.id } });
  await f.advance();
  return { f, order: await f.orderOf(orderId) };
}
const deliveryCost = (order: Readonly<{ deliveryCost: unknown }>) => Number(order.deliveryCost);

test("after a capture the delivery keeps the price the buyer saw in the row", async () => {
  const { f, order } = await touchedAfterRaise({ then: "capture" });
  expect(order).toMatchObject({ delivery: { method: "home" } });
  expect(deliveryCost(order)).toBe(10);
  expect(await f.run(async () => await prisma.teamNotice.count())).toBe(0);
});

test("the price seen is kept also when the seller already took the chat back", async () => {
  const { order } = await touchedAfterRaise({ then: "capture_and_return" });
  expect(deliveryCost(order)).toBe(10);
});

test("a row of a list that said no amounts is saved at the current price", async () => {
  const { order } = await touchedAfterRaise({ captureFirst: true });
  expect(deliveryCost(order)).toBe(12);
});

test("without a capture the new total is said and no delivery is saved yet", async () => {
  const { f, order } = await touchedAfterRaise({});
  expect(order).toMatchObject({ delivery: null });
  expect(f.sent.at(-1)!.text).toContain("47.00");
});

test("an agency that no longer exists saves no delivery and tells the seller once", async () => {
  const f = await fixture({ delivery: "agencies" });
  const orderId = await f.order();
  await f.taking({ orderId, data: { ...given, address: null, document: "45678901" } });
  await f.advance();
  const [list] = await f.messages();
  const [, second] = list!.options as Readonly<{ optionId: string; agencyId: string }>[];
  await f.run(() => prisma.deliveryOptionAgency.deleteMany({ where: { agencyId: second!.agencyId } }));
  await deleteAgencies([second!.agencyId]);
  f.after(minute);
  await f.run(() => prisma.orderTaking.updateMany({ data: { captureWithoutOrderAt: f.clock() } }));
  await f.change({ chosen: { optionId: second!.optionId as never, agencyId: second!.agencyId as never, replyId: list!.id } });
  await f.advance();
  await f.change({});
  await f.advance();

  expect(await f.orderOf(orderId)).toMatchObject({ delivery: null });
  expect(await f.notices("data_missing")).toHaveLength(1);
  expect(f.sent).toHaveLength(1);
});

/** A store with free delivery for everything, which can end or start between the list and the touch. */
async function touchedAfterPromotion(change: "ends" | "starts", capture: boolean) {
  const f = await fixture({ delivery: "two_homes" });
  const orderId = await f.order();
  await f.taking({ orderId });
  const start = () => f.run(() => prisma.freeDelivery.create({ data: { id: randomUUID(), name: "Envío gratis", minimum: 1, currency: "PEN", allZones: true,
    startsOn: new Date("2020-01-01T00:00:00Z"), endsOn: null, createdAt: new Date() } }));
  if (change === "ends") await start();
  await f.advance();
  const [list] = await f.messages();
  const [first] = list!.options as Readonly<{ optionId: string }>[];
  if (change === "ends") await f.run(() => prisma.freeDelivery.updateMany({ data: { endsOn: new Date("2020-01-02T00:00:00Z") } }));
  else await start();
  f.after(minute);
  if (capture) await f.run(() => prisma.orderTaking.updateMany({ data: { captureWithoutOrderAt: f.clock() } }));
  await f.change({ chosen: { optionId: first!.optionId as never, agencyId: null, replyId: list!.id } });
  await f.advance();
  return { f, order: await f.orderOf(orderId) };
}
const amounts = (order: Readonly<{ deliveryCharge: unknown; total: unknown }>) => ({ charge: Number(order.deliveryCharge), total: Number(order.total) });

test("the free delivery the buyer saw is kept after a capture when the promotion ended", async () => {
  const { order } = await touchedAfterPromotion("ends", true);
  expect(order).toMatchObject({ delivery: { method: "home" } });
  expect(amounts(order)).toEqual({ charge: 0, total: 35 });
});

test("a promotion that started after a capture does not change what the buyer saw", async () => {
  const { order } = await touchedAfterPromotion("starts", true);
  expect(amounts(order)).toEqual({ charge: 8, total: 43 });
});

test("without a capture an ended promotion says the new total and saves nothing yet", async () => {
  const { f, order } = await touchedAfterPromotion("ends", false);
  expect(order).toMatchObject({ delivery: null });
  expect(f.sent.at(-1)!.text).toContain("43.00");
});

/** The taking message sent once, put back as saved: what a run that stopped before its result leaves. */
async function interrupted(sendStartedAt: Date | null) {
  const f = await fixture();
  await f.taking({ orderId: await f.order() });
  await f.advance();
  await f.run(() => prisma.buyerReply.updateMany({ data: { state: "saved", sentAt: null, settledAt: null, externalMessageId: null, sendStartedAt } }));
  return f;
}

test("a saved message of a taking that did not start is delivered once and not written again", async () => {
  const f = await interrupted(null);
  await f.advance();

  expect(await f.messages()).toMatchObject([{ state: "sent" }]);
  expect(f.sent).toHaveLength(2);
});

test("a saved message of a taking that had started is left in doubt, told and logged", async () => {
  const f = await interrupted(new Date());
  const warn = vi.spyOn(log, "warn");
  await f.advance();
  const settled = warn.mock.calls.map(([fields]) => fields as unknown as Readonly<{ event: string; state: string }>).filter(({ event }) => event === "buyer_reply_settled");
  warn.mockRestore();

  expect((await f.messages()).filter(({ state }) => state === "in_doubt")).toHaveLength(1);
  expect(await f.notices("message_not_sent")).toHaveLength(1);
  expect(settled).toMatchObject([{ state: "in_doubt" }]);
});

test("an agency two options offer keeps what was told when another becomes its cheapest", async () => {
  const f = await fixture({ delivery: "shared_agencies" });
  const orderId = await f.order();
  await f.taking({ orderId, data: { ...given, address: null, document: "45678901" } });
  await f.advance();
  const [list] = await f.messages();
  const [, second] = list!.options as Readonly<{ optionId: string; agencyId: string }>[];
  await f.run(() => prisma.deliveryOption.updateMany({ where: { name: "Agencia" }, data: { priceAmount: 12 } }));
  f.after(minute);
  await f.run(() => prisma.orderTaking.updateMany({ data: { captureWithoutOrderAt: f.clock() } }));
  await f.change({ chosen: { optionId: second!.optionId as never, agencyId: second!.agencyId as never, replyId: list!.id } });
  await f.advance();

  expect(await f.orderOf(orderId)).toMatchObject({ delivery: { method: "agency", agency: { id: second!.agencyId }, pricing: { optionId: second!.optionId } } });
  expect(Number((await f.orderOf(orderId)).deliveryCost)).toBe(10);
  expect(await f.notices("data_missing")).toEqual([]);
});

test("a returned taking whose agency is gone saves no delivery and tells the seller once", async () => {
  const f = await fixture({ delivery: "agencies" });
  const orderId = await f.order();
  await f.taking({ orderId, data: { ...given, address: null, document: "45678901" } });
  await f.advance();
  const [list] = await f.messages();
  const [, second] = list!.options as Readonly<{ optionId: string; agencyId: string }>[];
  await f.run(() => prisma.deliveryOptionAgency.deleteMany({ where: { agencyId: second!.agencyId } }));
  await deleteAgencies([second!.agencyId]);
  f.after(minute);
  await f.run(() => prisma.orderTaking.updateMany({ data: { returnedAt: f.clock() } }));
  await f.change({ chosen: { optionId: second!.optionId as never, agencyId: second!.agencyId as never, replyId: list!.id } });
  await f.advance();
  await f.change({});
  await f.advance();

  expect(await f.orderOf(orderId)).toMatchObject({ delivery: null });
  expect(await f.notices("data_missing")).toHaveLength(1);
  expect(f.sent).toHaveLength(1);
});

test("a paid buyer whose agency is gone is asked again while a message is left, and the seller is told once", async () => {
  const f = await fixture({ delivery: "agencies" });
  const orderId = await f.order();
  await f.taking({ orderId, data: { ...given, address: null, document: "45678901" } });
  await f.advance();
  const [list] = await f.messages();
  const [, second] = list!.options as Readonly<{ optionId: string; agencyId: string }>[];
  await f.run(() => prisma.deliveryOptionAgency.deleteMany({ where: { agencyId: second!.agencyId } }));
  await deleteAgencies([second!.agencyId]);
  f.after(minute);
  await f.says("incoming", "ya pagué");
  await f.run(() => prisma.orderTaking.updateMany({ data: { captureWithoutOrderAt: f.clock() } }));
  await f.change({ chosen: { optionId: second!.optionId as never, agencyId: second!.agencyId as never, replyId: list!.id } });
  f.after(5 * minute);
  await f.advance();
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(f.sent[1]!.message).toMatchObject({ kind: "list", rows: [{ title: "Shalom Plaza" }] });
  expect(await f.orderOf(orderId)).toMatchObject({ delivery: null });
  expect(await f.notices("data_missing")).toHaveLength(1);
});

test("a paid buyer who has not chosen is asked with the list, and the seller is told only if they do not answer", async () => {
  const f = await fixture({ delivery: "agencies" });
  const orderId = await f.order();
  await f.taking({ orderId, data: { ...given, address: null, document: "45678901" } });
  await f.advance();
  f.after(minute);
  await f.says("incoming", "ya pagué");
  await f.run(() => prisma.orderTaking.updateMany({ data: { captureWithoutOrderAt: f.clock(), dueAt: f.clock() } }));
  await f.advance();
  f.after(5 * minute);
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(f.sent[1]!.message).toMatchObject({ kind: "list" });
  expect(await f.notices("data_missing")).toEqual([]);

  f.after(60 * minute);
  await f.advance();
  expect(await f.notices("data_missing")).toHaveLength(1);
});

test("a notice of a message not sent opens the buyer's message and is published at once", async () => {
  const f = await fixture();
  const buyers = await f.run(() => prisma.chatMessage.findFirstOrThrow({ where: { chatId: f.chatId, direction: "incoming" } }));
  await f.run(() => prisma.chatMessage.updateMany({ where: { id: buyers.id }, data: { uploadedByUserId: null } }));
  await f.taking({ orderId: null });
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => ({ success: true, data: undefined }));
  await f.giveUp();
  const published = publish.mock.calls.map(([name]) => name);
  publish.mockRestore();

  expect(await f.notices("message_not_sent")).toMatchObject([{ orderId: null, messageId: buyers.id }]);
  expect(published).toContain("team_notice_due");
});

test("the first message uses the language the handover read", async () => {
  const f = await fixture();
  await f.taking({ orderId: await f.order(), data: { ...given, language: "pt" } });
  await f.advance();

  expect(f.sent[0]!.text).toContain("Total a pagar agora");
});

const textOf = (sent: unknown) => JSON.stringify(sent);
const closed = async (f: Awaited<ReturnType<typeof fixture>>) => expect(await f.takings()).toMatchObject([{ finishedAt: expect.any(Date), paidAt: expect.any(Date), dueAt: null }]);

/** A taking whose total went out, ready for its payment. */
async function totalled(options: Store = {}) {
  const f = await fixture(options);
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.advance();
  expect(f.sent).toHaveLength(1);
  return { f, orderId };
}

test("a full payment sends one closing although the event repeats", async () => {
  const { f, orderId } = await totalled();
  await f.pay(orderId, 43);
  expect(await f.takings()).toMatchObject([{ dueAt: expect.any(Date) }]);
  await f.advance();
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(textOf(f.sent[1])).toContain("¡Todo listo! Confirmamos tu pago. Te enviamos 1 × Polo · M a Av. Cayma 412, Cayma. Ya lo estamos preparando.");
  expect(await f.messages()).toContainEqual(expect.objectContaining({ purpose: "closing", state: "sent", writtenBy: "fixed" }));
  await closed(f);
  expect(await f.notices("closing_not_sent")).toEqual([]);
});

test("a partial payment sends none and the rest sends it", async () => {
  const { f, orderId } = await totalled();
  await f.pay(orderId, 20);
  await f.advance();
  expect(f.sent).toHaveLength(1);

  await f.pay(orderId, 23);
  await f.advance();
  expect(f.sent).toHaveLength(2);
  await closed(f);
});

test("a paid order without stock notifies and sends nothing", async () => {
  const f = await fixture({ stock: 0n });
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.pay(orderId, 35);
  await f.advance();
  // The delivery raised the total after the payment; the rest completes it.
  await f.pay(orderId, 8);
  await f.advance();

  expect(f.sent).toEqual([]);
  expect(await f.notices("paid_waiting_stock")).toHaveLength(1);
  await closed(f);
});

test("changing the option cancels what has not left and a later payment notifies", async () => {
  const { f, orderId } = await totalled();
  f.after(minute);
  await f.stop();
  await f.pay(orderId, 43);
  await f.advance();

  expect(f.sent).toHaveLength(1);
  expect(await f.notices("closing_not_sent")).toHaveLength(1);
  await closed(f);
});

test("a closing 24 hours after the last message is not sent and notifies", async () => {
  const { f, orderId } = await totalled();
  f.after(2 * day);
  await f.pay(orderId, 43);
  await f.advance();

  expect(f.sent).toHaveLength(1);
  expect(await f.notices("closing_not_sent")).toHaveLength(1);
  await closed(f);
});

test("a closing the provider refuses notifies and is not tried again", async () => {
  const { f, orderId } = await totalled({ script: [undefined as never, { kind: "not_sent", reason: "refused", retryable: false } as never] });
  await f.pay(orderId, 43);
  await f.advance();
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(await f.notices("closing_not_sent")).toHaveLength(1);
  expect(await f.notices("message_not_sent")).toEqual([]);
  await closed(f);
});

test("a payment approved before the delivery notifies the change and the difference sends the closing", async () => {
  const f = await fixture();
  const orderId = await f.order();
  await f.taking({ orderId, data: emptyTakenData });
  await f.pay(orderId, 35);
  await f.advance();
  expect(f.sent).toEqual([]);

  await f.change(given);
  await f.advance();
  expect(await f.notices("delivery_raised_total")).toHaveLength(1);
  expect(await f.messages()).toEqual([]);

  await f.pay(orderId, 8);
  await f.advance();
  expect(f.sent).toHaveLength(1);
  expect(textOf(f.sent[0])).toContain("¡Todo listo!");
  await closed(f);
});

test("a cancelled order ends its taking", async () => {
  const { f, orderId } = await totalled();
  await f.run(async () => expect(await orders.cancel(orderId, f.seller)).toMatchObject({ success: true }));
  expect(await f.takings()).toMatchObject([{ dueAt: expect.any(Date) }]);
  await f.advance();

  expect(await f.takings()).toMatchObject([{ finishedAt: expect.any(Date) }]);
  expect(f.sent).toHaveLength(1);
});

const dayFrom = (offset: number) => salesCalendarDay(new Date(Date.now() + offset * day));

test.each([
  { title: "the saved day has come: the closing says the next one and the order keeps it", saved: dayFrom(-1), kept: dayFrom(-1), says: true, then: dayFrom(1) },
  { title: "a day of the seller that passed is not said", saved: dayFrom(-1), kept: dayFrom(-3), says: false, then: dayFrom(-1) },
])("$title", async ({ saved, kept, says, then }) => {
  const f = await fixture();
  await f.run(() => prisma.deliveryOption.updateMany({ data: { dispatchWeekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2 } }));
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.advance();
  await f.run(() => prisma.order.update({ where: { id: orderId }, data: { scheduledDispatchDate: new Date(saved) } }));
  await f.run(() => prisma.orderTaking.updateMany({ data: { savedDay: new Date(kept) } }));
  await f.pay(orderId, 43);
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(textOf(f.sent[1])).toContain(says ? "y llega aproximadamente el" : "Ya lo estamos preparando.");
  expect((await f.orderOf(orderId)).scheduledDispatchDate?.toISOString().slice(0, 10)).toBe(then);
});

/** The internal count of `docs/automatic-replies.md`: orders taken by the month of their first message, and how many ended paid. */
const internalCount = `
  SELECT "companyId", to_char("firstSentAt" AT TIME ZONE 'America/Lima', 'YYYY-MM') AS month, count(*)::int AS taken, count("paidAt")::int AS paid
  FROM "OrderTaking" WHERE "orderId" IS NOT NULL AND "firstSentAt" IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2`;

test("the internal count keeps each order in the month it was taken", async () => {
  const f = await fixture();
  for (const paidAt of [new Date("2027-02-03T12:00:00Z"), null, null]) {
    const orderId = await f.order();
    await f.taking({ orderId });
    await f.run(() => prisma.orderTaking.updateMany({ where: { orderId }, data: { firstSentAt: new Date("2027-01-20T12:00:00Z"), paidAt, finishedAt: new Date(), dueAt: null } }));
  }
  const rows = await f.run(() => prisma.$queryRawUnsafe<{ companyId: string }[]>(internalCount));

  expect(rows.filter((row) => row.companyId === f.seller.companyId)).toMatchObject([{ month: "2027-01", taken: 3, paid: 1 }]);
});

test.each([
  { title: "the saved day has passed", saved: dayFrom(-1) },
  { title: "the saved day is still to come", saved: dayFrom(3) },
])("an order shipped with a partial payment gets its closing when the rest is paid: $title", async ({ saved }) => {
  const { f, orderId } = await totalled();
  await f.run(() => prisma.order.update({ where: { id: orderId }, data: { scheduledDispatchDate: new Date(saved) } }));
  await f.run(() => prisma.orderTaking.updateMany({ data: { savedDay: new Date(saved) } }));
  await f.pay(orderId, 20);
  await f.run(async () => expect(await orders.ship(orderId, f.seller)).toMatchObject({ success: true }));
  await f.pay(orderId, 23);
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(textOf(f.sent[1])).toContain("Av. Cayma 412, Cayma.");
  expect(textOf(f.sent[1])).not.toMatch(/Sale el|preparando/);
  expect((await f.orderOf(orderId)).scheduledDispatchDate?.toISOString().slice(0, 10)).toBe(saved);
  await closed(f);
});

test("an order shipped while its closing is prepared gets it in the next run", async () => {
  const { f, orderId } = await totalled();
  await f.run(() => prisma.deliveryOption.updateMany({ data: { dispatchWeekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2 } }));
  await f.run(() => prisma.order.update({ where: { id: orderId }, data: { scheduledDispatchDate: new Date(dayFrom(-1)) } }));
  await f.run(() => prisma.orderTaking.updateMany({ data: { savedDay: new Date(dayFrom(-1)) } }));
  await f.pay(orderId, 43);
  const move = takenOrders.moveDispatchDay;
  const spy = vi.spyOn(takenOrders, "moveDispatchDay").mockImplementationOnce(async (access, from, to) => {
    await f.run(async () => expect(await orders.ship(orderId, f.seller)).toMatchObject({ success: true }));
    return move(access, from, to);
  });
  onTestFinished(() => spy.mockRestore());

  await f.advance();
  expect(spy).toHaveBeenCalled();
  expect(f.sent).toHaveLength(1);
  await f.advance();

  expect(f.sent).toHaveLength(2);
  expect(textOf(f.sent[1])).not.toMatch(/Sale el|preparando/);
  await closed(f);
});

/** Resolves once some other session waits for a lock that `pid` holds. */
async function blockedBy(f: Awaited<ReturnType<typeof fixture>>, pid: number) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [waiting] = await f.run(() => prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`);
    if (waiting!.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** A change of the order by the seller that the job runs into: it holds the order and, once the job waits for it, touches the taking. */
async function sellerChange(f: Awaited<ReturnType<typeof fixture>>, orderId: string) {
  const held = Promise.withResolvers<number>();
  const blocked = Promise.withResolvers<void>();
  const done = f.run(() => withinTransaction(async () => {
    await prisma.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
    const [session] = await prisma.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`;
    held.resolve(session!.pid);
    await blocked.promise;
    return touchTakings([orderId as OrderId]);
  }, { timeout: 15_000 }));
  void blockedBy(f, await held.promise).finally(blocked.resolve);
  return { done };
}

/** Starts the seller's change right after the job's `call`th use of `method`; answers how that change ended. */
function sellerAfter(f: Awaited<ReturnType<typeof fixture>>, orderId: string, method: "readTakenOrder" | "saveTakenDetails", call: number) {
  let seller: Awaited<ReturnType<typeof sellerChange>> | undefined;
  let calls = 0;
  const real = takenOrders[method] as (...input: unknown[]) => Promise<unknown>;
  const spy = vi.spyOn(takenOrders, method).mockImplementation((async (...input: unknown[]) => {
    const result = await real(...input);
    if (++calls === call) seller = await sellerChange(f, orderId);
    return result;
  }) as never);
  onTestFinished(() => spy.mockRestore());
  return async () => {
    expect(seller).toBeDefined();
    return seller!.done;
  };
}

const beside = "a payment at the same time as a notice of its taking does not deadlock";

test.each([
  { title: "with a notice", arrange: async (f: Awaited<ReturnType<typeof fixture>>) => { f.after(2 * day); } },
  { title: "without a notice", arrange: async (f: Awaited<ReturnType<typeof fixture>>) => {
    await f.run(() => prisma.orderTaking.updateMany({ data: { returnedAt: new Date() } }));
  } },
])(`${beside}: plan $title`, async ({ arrange }) => {
  const { f, orderId } = await totalled();
  await arrange(f);
  await f.pay(orderId, 43);
  // The second read is the last one before the plan is written.
  const seller = sellerAfter(f, orderId, "readTakenOrder", 2);
  await f.advance();

  expect(await seller()).toMatchObject({ success: true });
  await closed(f);
});

test(`${beside}: saving the data`, async () => {
  const f = await fixture();
  const orderId = await f.order();
  await f.taking({ orderId });
  await f.pay(orderId, 35);
  const seller = sellerAfter(f, orderId, "saveTakenDetails", 1);
  await f.advance();

  expect(await seller()).toMatchObject({ success: true });
  expect(await f.notices("delivery_raised_total")).toHaveLength(1);
});

test.each([
  { title: "a message sent", script: [] },
  { title: "a message refused", script: [{ kind: "not_sent", reason: "refused", retryable: false }] as never },
])(`${beside}: settling $title`, async ({ script }) => {
  let seller: Awaited<ReturnType<typeof sellerChange>> | undefined;
  let orderId = "";
  const f: Awaited<ReturnType<typeof fixture>> = await fixture({ script, beforeAnswer: async () => { seller = await sellerChange(f, orderId); } });
  orderId = await f.order();
  await f.taking({ orderId });
  await f.advance();

  expect(await seller!.done).toMatchObject({ success: true });
  expect(await f.messages()).toMatchObject([{ state: expect.not.stringMatching("saved") }]);
});

test.each([
  { title: "a stopped taking", arrange: async (f: Awaited<ReturnType<typeof fixture>>) => { f.after(minute); await f.stop(); }, told: 1 },
  { title: "a seller who took the chat back and approved the payment", arrange: async (f: Awaited<ReturnType<typeof fixture>>) => {
    await f.run(() => prisma.orderTaking.updateMany({ data: { returnedAt: new Date() } }));
  }, told: 0 },
])("giving a paid order up tells an owed closing once: $title", async ({ arrange, told }) => {
  const { f, orderId } = await totalled();
  await arrange(f);
  await f.pay(orderId, 43);
  await f.run(() => prisma.orderTaking.updateMany({ data: { dueAt: f.clock() } }));
  await f.giveUp();
  await f.giveUp();

  expect(await f.notices("closing_not_sent")).toHaveLength(told);
  expect(await f.takings()).toMatchObject([{ dueAt: null }]);
});

test("giving up on a stopped taking whose closing was left saved tells it once", async () => {
  const { f, orderId } = await totalled();
  await f.pay(orderId, 43);
  await f.advance();
  expect(f.sent).toHaveLength(2);
  await f.run(() => prisma.buyerReply.updateMany({ where: { purpose: "closing" },
    data: { state: "saved", sentAt: null, settledAt: null, externalMessageId: null, sendStartedAt: f.clock() } }));
  await f.stop();
  await f.run(() => prisma.orderTaking.updateMany({ data: { finishedAt: null, dueAt: f.clock() } }));
  await f.giveUp();

  expect(await f.notices("message_not_sent")).toHaveLength(1);
  expect(await f.notices("closing_not_sent")).toEqual([]);
});

test("giving up on a cancelled paid order owes no closing", async () => {
  const { f, orderId } = await totalled();
  f.after(minute);
  await f.stop();
  await f.pay(orderId, 43);
  await f.run(async () => expect(await orders.cancel(orderId as OrderId, f.seller)).toMatchObject({ success: true }));
  await f.run(() => prisma.orderTaking.updateMany({ data: { dueAt: f.clock() } }));
  await f.giveUp();

  expect(await f.notices("closing_not_sent")).toEqual([]);
});
