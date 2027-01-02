import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { takingCapabilities } from "@core/src/composition/taking-capabilities";
import { advanceChatReplies as advanceHandler } from "@core/src/composition/event-handlers";
import { replyReadingCapabilities } from "@core/src/composition/event-handlers";
import { automaticReplies, createChatReplies, replySettings, republishConfiguredDueReplies } from "@core/src/features/automatic-replies/composition";
import type { WriteReply } from "@core/src/features/automatic-replies/application/write-reply";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import { recordTurn } from "@core/src/features/automatic-replies/infrastructure/turn-repository";
import { findCatalogTerms } from "@core/src/features/automatic-replies/infrastructure/catalog-terms";
import { findUnclaimedNotices } from "@core/src/features/automatic-replies/infrastructure/reply-repository";
import { automaticRepliesFeature } from "@core/src/features/business-features/composition";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { findConfiguredUndecidedNotices, readConfiguredReplyState, recordConfiguredReplyLink, settleConfiguredNotice } from "@core/src/features/orders/composition";
import { isConfiguredChangeNoticeArmed } from "@core/src/features/orders/composition";
import { saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { createTestCompany, deleteSeededProducts, seedProduct, setTestStock } from "@core/src/features/products/infrastructure/product-seed";
import { simulatedReplySender, type ScriptedAnswer } from "@core/tests/support/simulated-reply-sender";
import type { OrderLinkActionId } from "@core/src/features/orders/domain/order-review";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ChatMessageOutcomes, ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ReplyFacts, ReplyReading } from "@core/src/features/orders/domain/reply-facts";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

import { sealAccess } from "@core/src/features/messaging-connection/infrastructure/access-seal";
import { messagingConnectionEnv } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-env";
import { startFakeMetaServer } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";

// No AI in tests: without a key the writer of the production composition answers that it is unavailable.
vi.hoisted(() => { delete process.env.OPENAI_API_KEY; });

const minute = 60_000;
const facts: ReplyFacts = { language: "es", otherLanguage: false, alsoForSeller: false, complaint: false, waitsForSeller: false };
const reading = (over: Partial<ReplyReading> = {}): ReplyReading => ({ facts, intent: "requests", payment: null, lowerPrice: false, unavailable: [], ...over });

/** A store with the feature and the setting on, a chat, and a polo and a cap in stock. Its clock starts ahead of the switches. */
async function fixture(options: Readonly<{ send?: readonly ScriptedAnswer[]; sendDeadlineMs?: number }> = {}) {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID();
  const contactId = randomUUID();
  const chatId = randomUUID() as ChatId;
  const orderId = randomUUID() as OrderId;
  const start = Date.now() + 10 * minute;
  let now = start;
  const inTenant = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  const seeded = await inTenant(async () => {
    await createTestCompany({ data: { id: companyId, name: "Replies", country: "PE", catalogSubdomain: `tienda-${companyId.slice(0, 8)}` } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
    await prisma.automaticReplySettings.create({ data: { mode: "attends", switchedOnAt: new Date(Date.now() - minute) } });
    const polo = await seedProduct({ name: "Polo básico", variants: ["S", "M"].map((Talla) => ({ attributes: { Talla }, salePrice: 35, stock: 3 })) });
    const cap = await seedProduct({ name: "Gorra trucker", variants: [{ salePrice: 20, stock: 3 }] });
    return { polo, cap };
  });
  await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, automaticRepliesFeature, true);
  const poloId = seeded.polo.productId as ProductId;
  const poloM = seeded.polo.variantIds[1] as VariantId;
  const capId = seeded.cap.productId as ProductId;
  const capVariant = seeded.cap.variantIds[0] as VariantId;

  const published: ChatMessageId[] = [];
  const written: string[] = [];
  /** What happens in the world while the text is written: between the plan and the last look. */
  let whileWriting: (() => Promise<unknown>) | null = null;
  const writeReply: WriteReply = async (input) => {
    written.push(input.buyerText);
    const event = whileWriting;
    whileWriting = null;
    await event?.();
    return err({ code: "WRITER_UNAVAILABLE", message: "No AI in tests" });
  };
  /** What happens while a send has no answer yet; once. */
  let whileSending: (() => Promise<unknown>) | null = null;
  const { sender, sent } = simulatedReplySender(options.send, async () => {
    const event = whileSending;
    whileSending = null;
    await event?.();
  });
  const replies = createChatReplies({
    taking: takingCapabilities(),
    readReplyState: readConfiguredReplyState,
    settleNotice: settleConfiguredNotice,
    findUndecidedNotices: findConfiguredUndecidedNotices,
    recordReplyLink: ({ id, orderId }) => recordConfiguredReplyLink({ id: id as string as OrderLinkActionId, orderId }),
    publishNotice: async ({ messageId }) => { published.push(messageId); return ok(null); },
  }, { sender, writeReply, clock: () => new Date(now), signalAfter: (ms) => AbortSignal.timeout(Math.min(ms, options.sendDeadlineMs ?? 200)) });
  const advance = (over: Partial<{ lastAttempt: boolean }> = {}) => replies.advance({ companyId, chatId }, { signal: new AbortController().signal, attempt: 1, lastAttempt: false, ...over });

  /** A line the reading added to the open order. */
  const addLine = (variantId: VariantId, productName: string, attributes: Record<string, string>, price: number, quantity = 1) => inTenant(async () => {
    const branch = await prisma.branch.findFirstOrThrow({ where: { isMain: true } });
    const amount = price * quantity;
    const existing = await prisma.order.findFirst({ where: { id: orderId } });
    const order = existing
      ? await prisma.order.update({ where: { companyId_createdAt_id: { companyId, createdAt: existing.createdAt, id: orderId } }, data: { total: { increment: amount }, itemsTotal: { increment: amount } } })
      : await prisma.order.create({ data: { id: orderId, number: 1001, chatId, sellerId, branchId: branch.id, currency: "PEN", total: amount, itemsTotal: amount, createdAt: new Date() } });
    await prisma.orderItem.create({ data: { orderId, orderCreatedAt: order.createdAt, variantId, productName, variantAttributes: attributes, quantity, unitPrice: price, subtotal: amount } });
  });
  const message = (direction: "incoming" | "outgoing", over: Readonly<{ sentAt?: Date | null; text?: string }> = {}) => inTenant(async () => {
    const messageId = randomUUID() as ChatMessageId;
    await prisma.chatMessage.create({ data: { id: messageId, chatId, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction,
      source: direction === "incoming" ? "contact" : "seller", type: "text", text: over.text ?? "hola", uploadedByUserId: sellerId, registeredBySessionId: "session-1",
      sentAt: over.sentAt === undefined ? new Date(now) : over.sentAt, receivedAt: new Date(now) } });
    return messageId;
  });
  /** A buyer message the reading left with its outcomes and its turn. */
  const read = async (outcomes: ChatMessageOutcomes, over: Readonly<{ reading?: ReplyReading; sentAt?: Date | null; text?: string }> = {}) => {
    const messageId = await message("incoming", over);
    await inTenant(() => withinTransaction(async () => {
      await prisma.chatMessageOutcome.create({ data: { messageId, outcomes: outcomes as unknown as object[], noticeDecision: { kind: "undecided" } } });
      return recordTurn({ messageId, chatId, reading: over.reading ?? reading() });
    }));
    return messageId;
  };
  const added = (variantId: VariantId, productId: ProductId): ChatMessageOutcomes =>
    [{ kind: "added", variantId, quantity: 1 as PositiveInteger, identification: { method: "text", productId, confidence: null } }];
  const addsPolo = async (over: Parameters<typeof read>[1] = {}) => { await addLine(poloM, "Polo básico", { Talla: "M" }, 35); return read(added(poloM, poloId), { text: "el polo en M", ...over }); };
  const addsCap = async (over: Parameters<typeof read>[1] = {}) => { await addLine(capVariant, "Gorra trucker", {}, 20); return read(added(capVariant, capId), { text: "una gorra", ...over }); };
  /** A polo without its size, asked in a size it does not have: the reply asks it, in place of today's notice. */
  const asksSize = async () => {
    const pendingId = randomUUID() as ChatPendingId;
    const messageId = await read([{ kind: "pending_created", pendingId }, { kind: "variant_missing", productId: poloId, identification: null }], { text: "quiero un polo XL" });
    await inTenant(() => withinTransaction(() => saveChatPendings(chatId, { readyRemembered: false, pendings: [{ id: pendingId, subject: { kind: "variant", productId: poloId },
      known: {}, quantity: 1 as PositiveInteger, price: null, order: null, lastChangedAt: new Date(), sourceMessageId: messageId, requestId: pendingId, doubt: null, pointSince: new Date(), acknowledgedAt: null }] })));
    return messageId;
  };

  const stored = () => inTenant(() => prisma.buyerReply.findMany({ orderBy: { createdAt: "asc" } }));
  const states = async () => (await stored()).map((reply) => [reply.state, reply.reason]);
  const notice = async (messageId: ChatMessageId) => (await inTenant(() => prisma.chatMessageOutcome.findFirstOrThrow({ where: { messageId } }))).noticeDecision;
  const openTurns = () => inTenant(() => prisma.replyTurn.findMany({ where: { state: { not: "closed" } }, orderBy: { createdAt: "asc" } }));

  return { companyId, chatId, orderId, sellerId, poloM, poloId, capVariant, inTenant, advance, replies, addsPolo, addsCap, asksSize, read, message, stored, states, notice, openTurns, sent, written, published,
    /** Minutes after the start. */
    at: (minutes: number) => { now = start + minutes * minute; },
    time: () => new Date(now),
    whileWriting: (event: () => Promise<unknown>) => { whileWriting = event; },
    whileSending: (event: () => Promise<unknown>) => { whileSending = event; },
    async cleanup() {
      await inTenant(async () => {
        for (const table of ["replyTurn", "buyerReply", "automaticReplySettings", "chatPendings", "chatMessageOutcome", "orderMessage", "orderLinkAction", "orderItem", "order", "chatMessage", "chat", "contact"] as const)
          await (prisma[table] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
        await deleteSeededProducts();
      });
      await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, automaticRepliesFeature, false);
      await inTenant(async () => {
        await systemPrisma.user.deleteMany({ where: { companyId } });
        await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
        await prisma.company.delete({ where: { id: companyId } });
      });
    } };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function scenario(run: (f: Fixture) => Promise<void>, options: Parameters<typeof fixture>[0] = {}) {
  const f = await fixture(options);
  try { await run(f); } finally { await f.cleanup(); }
}

const done = { success: true, data: null };
const notSent = { kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false };

test("nothing leaves in a pause, and one reply leaves when it ends", () => scenario(async (f) => {
  await f.message("outgoing", { text: "ahorita te atiendo" });
  f.at(5);
  const message = await f.addsPolo();
  expect(await f.advance()).toEqual(done);
  f.at(29);
  expect(await f.advance()).toEqual(done);
  expect([f.sent.length, await f.states()]).toEqual([0, []]);
  expect(await f.openTurns()).toMatchObject([{ state: "waiting", dueAt: new Date(f.time().getTime() + minute) }]);
  f.at(31);
  expect(await f.advance()).toEqual(done);
  expect(f.sent).toHaveLength(1);
  expect(f.sent[0]!.text).toContain("Polo básico");
  expect(f.sent[0]!.text).toContain("/checkout/");
  expect(await f.states()).toEqual([["sent", null]]);
  expect(await f.openTurns()).toEqual([]);
  expect(await f.notice(message)).toEqual({ kind: "none" });
}));

test("the echo of a reply that was reported as failed later is not taken as written by the seller", () => scenario(async (f) => {
  await f.addsPolo();
  await f.advance();
  const [reply] = await f.stored();
  await f.inTenant(() => prisma.buyerReply.updateMany({ data: { state: "not_sent", reason: "other", sentAt: null } }));
  const echo = await f.message("outgoing", { text: reply!.text });
  await f.inTenant(() => prisma.chatMessage.update({ where: { id: echo }, data: { externalId: reply!.externalMessageId! } }));
  await f.addsCap();
  await f.advance();
  expect(f.sent).toHaveLength(2);
}));

test("two messages of a pause get one reply with both products", () => scenario(async (f) => {
  await f.message("outgoing");
  f.at(5);
  await f.addsPolo();
  await f.advance();
  f.at(7);
  await f.addsCap();
  await f.advance();
  expect(f.sent).toHaveLength(0);
  f.at(31);
  await f.advance();
  expect(f.sent).toHaveLength(1);
  expect(f.sent[0]!.text).toContain("Polo básico");
  expect(f.sent[0]!.text).toContain("Gorra trucker");
  expect(f.written).toEqual(["el polo en M\nuna gorra"]);
}));

test("a saved reply is cancelled when the seller writes, and is not listed for the chat", () => scenario(async (f) => {
  const message = await f.addsPolo();
  f.whileWriting(async () => { f.at(1); await f.message("outgoing", { text: "yo te confirmo" }); });
  expect(await f.advance()).toEqual(done);
  expect([f.sent.length, await f.states()]).toEqual([0, [["cancelled", "seller_wrote"]]]);
  expect(await f.openTurns()).toEqual([]);
  expect(await f.inTenant(() => automaticReplies.findChatReplies([message]))).toEqual({ success: true, data: [] });
  expect(await f.notice(message)).toEqual({ kind: "none" });
}));

test("the same message twice, or a retry, leaves one reply and one send", () => scenario(async (f) => {
  await f.addsPolo();
  // The process stops while writing: nothing was saved, and the retry plans again.
  f.whileWriting(async () => { throw new Error("The process stopped"); });
  await expect(f.advance()).rejects.toThrow("The process stopped");
  expect(await f.advance()).toEqual(done);
  expect(await f.advance()).toEqual(done);
  expect([f.sent.length, await f.states()]).toEqual([1, [["sent", null]]]);
  // It stops with the send started and no result: in doubt, never sent again.
  await f.inTenant(() => prisma.buyerReply.updateMany({ data: { state: "saved", sentAt: null, externalMessageId: null, sendStartedAt: f.time() } }));
  await f.inTenant(() => prisma.replyTurn.updateMany({ data: { state: "replied", dueAt: f.time() } }));
  expect(await f.advance()).toEqual(done);
  expect([f.sent.length, await f.states()]).toEqual([1, [["in_doubt", null]]]);
}));

test("a refused send and one without an answer end in their state with one notice and no second send", async () => {
  const cases: readonly Readonly<{ answer: ScriptedAnswer; state: readonly [string, string | null] }>[] = [
    { answer: { kind: "not_sent", reason: "refused", retryable: false }, state: ["not_sent", "refused"] },
    { answer: "silence", state: ["in_doubt", null] },
    { answer: "throws", state: ["in_doubt", null] },
  ];
  for (const { answer, state } of cases) await scenario(async (f) => {
    const message = await f.addsPolo();
    expect(await f.advance()).toEqual(done);
    expect(await f.advance()).toEqual(done);
    expect([f.sent.length, await f.states()]).toEqual([1, [state]]);
    expect(await f.notice(message)).toEqual(notSent);
    expect(new Set(f.published)).toEqual(new Set([message]));
    expect(await f.openTurns()).toEqual([]);
  }, { send: [answer] });
});

test("a retryable refusal is retried, and the last attempt ends it with its reason", () => scenario(async (f) => {
  await f.addsPolo();
  expect(await f.advance()).toMatchObject({ success: false, error: { code: "REPLY_NOT_SENT_YET" } });
  expect(await f.states()).toEqual([["saved", null]]);
  expect(await f.advance({ lastAttempt: true })).toEqual(done);
  expect([f.sent.length, await f.states()]).toEqual([2, [["not_sent", "disconnected"]]]);
}, { send: Array.from({ length: 2 }, () => ({ kind: "not_sent" as const, reason: "disconnected" as const, retryable: true })) }));

test("giving a chat up ends its saved reply and tells the seller once", () => scenario(async (f) => {
  const message = await f.addsPolo();
  await f.advance();
  const second = await f.addsCap();
  expect(await f.replies.giveUp({ companyId: f.companyId, chatId: f.chatId }, "RETRIES_EXHAUSTED")).toEqual(done);
  expect(await f.states()).toEqual([["not_sent", "other"]]);
  expect(await f.openTurns()).toEqual([]);
  expect(await f.notice(second)).toEqual(notSent);
  // The added polo has no notice of its own, so only the newest message tells the seller.
  expect(await f.notice(message)).toEqual({ kind: "none" });
  expect(f.published).toEqual([second]);
}, { send: [{ kind: "not_sent", reason: "other", retryable: true }] }));

test("a buyer message older than 24 hours, or without a time, is not answered and notifies", async () => {
  await scenario(async (f) => {
    const message = await f.addsPolo();
    f.at(25 * 60);
    await f.advance();
    expect([f.sent.length, await f.states()]).toEqual([0, [["not_sent", "window_closed"]]]);
    expect(await f.notice(message)).toEqual(notSent);
  });
  await scenario(async (f) => {
    const message = await f.addsPolo({ sentAt: null });
    await f.advance();
    expect([f.sent.length, await f.states()]).toEqual([0, [["not_sent", "unknown_time"]]]);
    expect(await f.notice(message)).toEqual(notSent);
  });
});

test("a short product stops the link when planning and again before sending", async () => {
  await scenario(async (f) => {
    const message = await f.addsPolo();
    await f.inTenant(() => setTestStock(f.poloM, 0));
    await f.advance();
    expect([f.sent.length, await f.states()]).toEqual([0, []]);
    expect(await f.notice(message)).toMatchObject({ kind: "reply", notice: { kind: "short_stock", orderId: f.orderId } });
  });
  await scenario(async (f) => {
    const message = await f.addsPolo();
    f.whileWriting(() => f.inTenant(() => setTestStock(f.poloM, 0)));
    await f.advance();
    expect([f.sent.length, await f.states()]).toEqual([0, [["not_sent", "out_of_stock"]]]);
    expect(await f.notice(message)).toMatchObject({ kind: "reply", notice: { kind: "short_stock", orderId: f.orderId } });
  });
});

test("a saved reply leaves with the store's current link", () => scenario(async (f) => {
  await f.addsPolo();
  f.whileWriting(() => f.inTenant(() => prisma.company.update({ where: { id: f.companyId }, data: { catalogSubdomain: `nueva-${f.companyId.slice(0, 8)}` } })));
  await f.advance();
  expect(f.sent[0]!.text).toContain(`nueva-${f.companyId.slice(0, 8)}.`);
  expect(f.sent[0]!.text).not.toContain("tienda-");
  expect((await f.stored())[0]!.text).toBe(f.sent[0]!.text);
}));

test("an order edited by the seller leaves with the fixed text and current data", () => scenario(async (f) => {
  await f.addsPolo();
  f.whileWriting(() => f.inTenant(async () => {
    await prisma.orderItem.updateMany({ data: { quantity: 2, subtotal: 70 } });
    await prisma.order.updateMany({ data: { total: 70, itemsTotal: 70 } });
  }));
  await f.advance();
  expect(f.sent[0]!.text).toContain("2 × Polo básico · M");
  expect(f.sent[0]!.text).toContain("70.00");
  expect((await f.stored())[0]!.writtenBy).toBe("fixed");
}));

test("switching off with a question saved stops it and sends the notice it had replaced", () => scenario(async (f) => {
  const message = await f.asksSize();
  f.whileWriting(() => f.inTenant(() => prisma.automaticReplySettings.updateMany({ data: { mode: "off", switchedOnAt: null } })));
  await f.advance();
  expect([f.sent.length, await f.states()]).toEqual([0, [["cancelled", "switched_off"]]]);
  expect(await f.notice(message)).toEqual({ kind: "outcomes", positions: [0, 1], others: [] });
  expect(await f.openTurns()).toEqual([]);
  expect(f.published).toEqual([message]);
}));

test("switching off and on again before the job runs answers nothing that arrived earlier", () => scenario(async (f) => {
  const message = await f.asksSize();
  f.at(2);
  await f.inTenant(() => prisma.automaticReplySettings.updateMany({ data: { mode: "attends", switchedOnAt: f.time() } }));
  await f.advance();
  expect([f.sent.length, await f.states(), f.written]).toEqual([0, [], []]);
  expect(await f.notice(message)).toEqual({ kind: "outcomes", positions: [0, 1], others: [] });
}));

test("a seller message that arrives late puts a saved reply back in the pause", () => scenario(async (f) => {
  f.at(5);
  await f.addsPolo();
  f.whileWriting(() => f.message("outgoing", { sentAt: new Date(f.time().getTime() - 5 * minute) }));
  await f.advance();
  expect([f.sent.length, await f.states()]).toEqual([0, [["cancelled", "seller_wrote"]]]);
  expect(await f.openTurns()).toMatchObject([{ state: "waiting", replyMessageId: null, dueAt: new Date(f.time().getTime() + 25 * minute) }]);
  f.at(31);
  await f.advance();
  // The same row goes back: one buyer message never has two replies.
  expect([f.sent.length, await f.states()]).toEqual([1, [["sent", null]]]);
}));

test("a newer message that changed the order gets one reply for both", () => scenario(async (f) => {
  await f.addsPolo();
  f.whileWriting(async () => { f.at(1); await f.addsCap(); });
  await f.advance();
  expect([f.sent.length, await f.states()]).toEqual([0, [["cancelled", "superseded"]]]);
  await f.advance();
  expect(f.sent).toHaveLength(1);
  expect(f.sent[0]!.text).toContain("Polo básico");
  expect(f.sent[0]!.text).toContain("Gorra trucker");
}));

test("a newer message with a complaint does not stop the reply to the earlier one", () => scenario(async (f) => {
  await f.addsPolo();
  let complaint: ChatMessageId | null = null;
  f.whileWriting(async () => {
    f.at(1);
    complaint = await f.read([{ kind: "no_intent" }], { reading: reading({ facts: { ...facts, complaint: true }, intent: "other" }) });
  });
  await f.advance();
  expect([f.sent.length, await f.states()]).toEqual([1, [["sent", null]]]);
  await f.advance();
  expect(f.sent).toHaveLength(1);
  expect(await f.notice(complaint!)).toMatchObject({ kind: "reply" });
  expect(await f.openTurns()).toEqual([]);
}));

test("a link sent by Yoyos arms the changed order notice and leaves the review pending", () => scenario(async (f) => {
  await f.addsPolo();
  await f.advance();
  const actions = await f.inTenant(() => prisma.orderLinkAction.findMany());
  expect(actions).toMatchObject([{ id: f.sent[0]!.replyId, orderId: f.orderId, userId: null, action: "send", reviewId: null }]);
  expect(await f.inTenant(() => isConfiguredChangeNoticeArmed(f.orderId))).toEqual({ success: true, data: true });
  expect(await f.inTenant(() => prisma.orderReview.count())).toBe(0);
  expect(await f.replies.confirmSent({ companyId: f.companyId, replyId: f.sent[0]!.replyId, externalMessageId: "other", at: f.time() }))
    .toMatchObject({ success: false, error: { code: "INVALID_REPLY_STATE" } });
}));

test("a confirmation moves a reply in doubt to sent", () => scenario(async (f) => {
  await f.addsPolo();
  await f.advance();
  const input = { companyId: f.companyId, replyId: f.sent[0]!.replyId, externalMessageId: "wa-42", at: f.time() };
  expect(await f.replies.confirmSent(input)).toEqual(done);
  expect(await f.replies.confirmSent(input)).toEqual(done);
  expect(await f.stored()).toMatchObject([{ state: "sent", externalMessageId: "wa-42" }]);
  expect(await f.replies.confirmSent({ ...input, replyId: randomUUID() as BuyerReplyId })).toMatchObject({ success: false, error: { code: "REPLY_NOT_FOUND" } });
}, { send: ["throws"] }));

test("a lost event is recovered by the minute job", () => scenario(async (f) => {
  await f.addsPolo();
  const published: unknown[] = [];
  const run = (minutes: number) => republishConfiguredDueReplies(new AbortController().signal,
    async (payload) => { published.push(payload); return ok(undefined); }, async () => ok(undefined), () => new Date(Date.now() + minutes * minute));
  const own = () => published.filter((payload) => (payload as { companyId: string }).companyId === f.companyId);
  await run(0);
  expect(own()).toEqual([]);
  expect(await run(3)).toEqual(done);
  expect(own()).toEqual([{ companyId: f.companyId, chatId: f.chatId }]);
  // Taken: its due time moved ahead, so the next run does not publish it again at once.
  await run(3);
  expect(own()).toHaveLength(1);
}));

test("in the production composition a buyer message leaves no turn, so no writer or sender is called", () => scenario(async (f) => {
  await f.inTenant(() => prisma.automaticReplySettings.deleteMany());
  const access = { companyId: f.companyId, userId: f.sellerId, permissions: ["settings.manage"] } as unknown as Parameters<typeof replySettings.change>[1];
  expect(await f.inTenant(() => replySettings.change({ kind: "mode", mode: "attends" }, access))).toMatchObject({ success: false, error: { code: "REPLY_CONNECTION_REQUIRED" } });
  expect(await f.inTenant(() => replyReadingCapabilities().openReplyReading({ chatId: f.chatId, receivedAt: new Date(), chosenOption: null }))).toEqual({ success: true, data: null });
}));

test("the handler of buyer_reply_due takes the chat with the production composition", () => scenario(async (f) => {
  await f.addsPolo();
  await f.inTenant(() => prisma.automaticReplySettings.updateMany({ data: { mode: "off", switchedOnAt: null } }));
  const handled = await advanceHandler.handler({ companyId: f.companyId, chatId: f.chatId }, { eventId: randomUUID(), occurredAt: new Date().toISOString() },
    { signal: new AbortController().signal, attempt: 1 });
  expect(handled).toEqual({ success: true, data: undefined });
  expect([await f.openTurns(), await f.states()]).toEqual([[], []]);
}));

test("a reply of «Atiende solo» leaves through the provider and is counted", () => scenario(async (f) => {
  const fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  try {
    fake.accessTokens.push("test-access");
    const access = sealAccess({ accessToken: "test-access", accessExpiresAt: null }, messagingConnectionEnv.tokenKey);
    if (!access.success) throw new Error(access.error.message);
    await f.inTenant(async () => {
      await prisma.messagingConnection.create({ data: { id: randomUUID(), phoneNumber: "+51900000100", externalAccountId: fake.script.accountId,
        externalNumberId: fake.script.numberId, status: "connected", access: new Uint8Array(access.data), connectedAt: new Date(), timeZone: "America/Lima" } });
      await prisma.contact.updateMany({ data: { phone: "+51988111222" } });
    });
    await f.addsPolo();
    const handled = await advanceHandler.handler({ companyId: f.companyId, chatId: f.chatId }, { eventId: randomUUID(), occurredAt: new Date().toISOString() },
      { signal: new AbortController().signal, attempt: 1 });
    expect(handled).toEqual({ success: true, data: undefined });
    expect(await f.states()).toEqual([["sent", null]]);
    expect(fake.requests.filter((request) => request.path.endsWith("/messages")).map((request) => request.body))
      .toMatchObject([{ to: "+51988111222", type: "text", text: { body: expect.stringContaining("Polo básico") } }]);
    expect(await f.inTenant(() => prisma.providerMessageCount.findMany())).toMatchObject([{ sent: 1 }]);
  } finally {
    vi.unstubAllEnvs();
    await fake.close();
    await f.inTenant(async () => {
      await prisma.messagingConnection.deleteMany();
      await prisma.providerMessageCount.deleteMany();
    });
  }
}));

test("the catalog terms are the company's names and values that the text says, without regard to case or accents", () => scenario(async (f) => {
  await scenario(async (other) => {
    await other.inTenant(() => seedProduct({ name: "Casaca ajena", variants: [{ attributes: { Color: "Verde" } }] }));
    expect(await findCatalogTerms(f.companyId, "El POLO BASICO en m, la casaca ajena verde", new AbortController().signal))
      .toEqual({ success: true, data: { productNames: ["Polo básico"], values: expect.arrayContaining(["S", "M"]) } });
  });
  expect(await findCatalogTerms(f.companyId, "Polo básico", AbortSignal.abort())).toMatchObject({ success: false });
}));

/** Longer than any step of a test: the overlapping run decides when the send answers. */
const patient = 20_000;
const retryableRefusal: ScriptedAnswer = { kind: "not_sent", reason: "disconnected", retryable: true };
const inDoubtTold = async (f: Fixture, message: ChatMessageId) => {
  expect(await f.states()).toEqual([["in_doubt", null]]);
  expect(await f.notice(message)).toEqual(notSent);
};
const sentKept = async (f: Fixture) => {
  expect([f.sent.length, await f.states()]).toEqual([1, [["sent", null]]]);
  expect(await f.stored()).toMatchObject([{ externalMessageId: expect.any(String), sentAt: expect.any(Date) }]);
};

test("two runs of a chat at once send its saved reply once", () => scenario(async (f) => {
  await f.addsPolo();
  // The first send is refused for now, which leaves a saved reply for both runs to find.
  expect(await f.advance()).toMatchObject({ success: false });
  await Promise.all([f.advance(), f.advance()]);
  expect(f.sent).toHaveLength(2);
}, { send: [retryableRefusal], sendDeadlineMs: patient }));

test("a send accepted after another run left it in doubt is recorded as sent", () => scenario(async (f) => {
  const message = await f.addsPolo();
  f.whileSending(async () => { expect(await f.advance()).toEqual(done); await inDoubtTold(f, message); });
  expect(await f.advance()).toEqual(done);
  await sentKept(f);
  expect(await f.openTurns()).toEqual([]);
}, { sendDeadlineMs: patient }));

test("a retryable refusal after another run left the reply in doubt is not sent again", () => scenario(async (f) => {
  const message = await f.addsPolo();
  f.whileSending(() => f.advance());
  expect(await f.advance()).toEqual(done);
  expect(await f.advance()).toEqual(done);
  expect(f.sent).toHaveLength(1);
  await inDoubtTold(f, message);
}, { send: [retryableRefusal], sendDeadlineMs: patient }));

test("a final refusal after another run left the reply in doubt changes nothing", () => scenario(async (f) => {
  const message = await f.addsPolo();
  f.whileSending(() => f.advance());
  expect(await f.advance()).toEqual(done);
  expect(f.sent).toHaveLength(1);
  await inDoubtTold(f, message);
}, { send: [{ kind: "not_sent", reason: "refused", retryable: false }], sendDeadlineMs: patient }));

test("the dead letter arriving during a send leaves it in doubt until the send answers", async () => {
  await scenario(async (f) => {
    const message = await f.addsPolo();
    f.whileSending(async () => { expect(await f.replies.giveUp({ companyId: f.companyId, chatId: f.chatId }, "RETRIES_EXHAUSTED")).toEqual(done); await inDoubtTold(f, message); });
    expect(await f.advance()).toEqual(done);
    await sentKept(f);
  }, { sendDeadlineMs: patient });
  await scenario(async (f) => {
    const message = await f.addsPolo();
    f.whileSending(() => f.replies.giveUp({ companyId: f.companyId, chatId: f.chatId }, "RETRIES_EXHAUSTED"));
    expect(await f.advance()).toEqual(done);
    expect(f.sent).toHaveLength(1);
    await inDoubtTold(f, message);
  }, { send: [retryableRefusal], sendDeadlineMs: patient });
});

test("a run that finishes writing after the chat was given up saves and sends nothing", () => scenario(async (f) => {
  const message = await f.addsPolo();
  f.whileWriting(() => f.replies.giveUp({ companyId: f.companyId, chatId: f.chatId }, "RETRIES_EXHAUSTED"));
  expect(await f.advance()).toEqual(done);
  expect([f.sent.length, await f.states()]).toEqual([0, []]);
  expect(await f.notice(message)).toEqual(notSent);
}));

test("a run that finishes writing late keeps the reply another run sent", () => scenario(async (f) => {
  await f.addsPolo();
  f.whileWriting(() => f.advance());
  expect(await f.advance()).toEqual(done);
  await sentKept(f);
}, { sendDeadlineMs: patient }));

test("a run that finishes writing late does not touch a send in progress", () => scenario(async (f) => {
  await f.addsPolo();
  let other: Promise<unknown> = Promise.resolve();
  let answer = () => {};
  f.whileWriting(() => new Promise<void>((sending) => {
    f.whileSending(() => new Promise<void>((resolve) => { answer = resolve; sending(); }));
    other = f.advance();
  }));
  expect(await f.advance()).toEqual(done);
  expect(await f.stored()).toMatchObject([{ state: "saved", sendStartedAt: expect.any(Date) }]);
  answer();
  expect(await other).toEqual(done);
  await sentKept(f);
}, { sendDeadlineMs: patient }));

test("a chat with a stored reading and reply that cannot be read is still given up", () => scenario(async (f) => {
  const message = await f.addsPolo();
  expect(await f.advance()).toMatchObject({ success: false });
  await f.inTenant(() => prisma.replyTurn.updateMany({ data: { reading: {} } }));
  await f.inTenant(() => prisma.buyerReply.updateMany({ data: { content: {} } }));
  expect(await f.advance()).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  expect(await f.replies.giveUp({ companyId: f.companyId, chatId: f.chatId }, "RETRIES_EXHAUSTED")).toEqual(done);
  expect(await f.states()).toEqual([["not_sent", "other"]]);
  expect(await f.openTurns()).toEqual([]);
  expect(await f.notice(message)).toEqual(notSent);
}, { send: [retryableRefusal] }));

test("a message without text is answered in the language of the buyer's last one, though it got no reply", () => scenario(async (f) => {
  await f.addsPolo({ reading: reading({ facts: { ...facts, language: "pt" } }) });
  await f.message("outgoing", { text: "yo te atiendo" });
  expect(await f.advance()).toEqual(done);
  f.at(31);
  await f.addsCap({ reading: reading({ facts: "no_text" }) });
  expect(await f.advance()).toEqual(done);
  expect(await f.stored()).toMatchObject([{ state: "sent", content: { language: "pt" } }]);
}));

test("a notice of a message no session registered is not republished, as nobody can take it", () => scenario(async (f) => {
  const message = await f.addsPolo();
  await f.inTenant(() => prisma.chatMessageOutcome.updateMany({ data: { noticeDecision: { kind: "outcomes", positions: [0], others: [] } } }));
  const unclaimed = () => f.inTenant(() => findUnclaimedNotices(f.chatId, new Date()));
  expect(await unclaimed()).toEqual({ success: true, data: [message] });
  await f.inTenant(() => prisma.chatMessage.updateMany({ data: { registeredBySessionId: null } }));
  expect(await unclaimed()).toEqual({ success: true, data: [] });
}));
