import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { orders, readConfiguredReplyState, settleConfiguredNotice } from "@core/src/features/orders/composition";
import { claimNotice } from "@core/src/features/orders/infrastructure/chat-message-notice-repository";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import type { PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ChatMessageOutcomes, ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

async function fixture() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const chatId = randomUUID() as ChatId;
  const orderId = randomUUID();
  const inTenant = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  const polo = await inTenant(async () => {
    await createTestCompany({ data: { id: companyId, name: "Replies", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
    await prisma.chat.create({ data: { id: chatId, contactId: contact.id } });
    const seeded = await seedProduct({ name: "Polo básico", variants: ["S", "M"].map((Talla) => ({ attributes: { Talla }, salePrice: 35, stock: 3 })) });
    const branch = await prisma.branch.findFirstOrThrow({ where: { isMain: true } });
    const order = await prisma.order.create({ data: { id: orderId, number: 1001, chatId, sellerId, branchId: branch.id, currency: "PEN", total: 35, itemsTotal: 35, createdAt: new Date() } });
    // The notice cycle reads the whole order, so it has its line.
    await prisma.orderItem.create({ data: { orderId, orderCreatedAt: order.createdAt, variantId: seeded.variantIds[0]!, productName: "Polo básico", variantAttributes: { Talla: "S" }, quantity: 1, unitPrice: 35, subtotal: 35 } });
    return seeded;
  });
  const addMessage = (outcomes: ChatMessageOutcomes) => inTenant(async () => {
    const messageId = randomUUID() as ChatMessageId;
    await prisma.chatMessage.create({ data: { id: messageId, chatId, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: "incoming",
      source: "contact", type: "text", text: "hola", uploadedByUserId: sellerId, registeredBySessionId: "session-1", sentAt: new Date(), receivedAt: new Date() } });
    await prisma.chatMessageOutcome.create({ data: { messageId, outcomes, noticeDecision: { kind: "undecided" } } });
    await prisma.orderMessage.create({ data: { orderId, messageId, createdAt: new Date(), linkChangeNotice: false } });
    return messageId;
  });
  const takeLink = () => inTenant(() => prisma.orderLinkAction.create({ data: { id: randomUUID(), orderId, userId: sellerId, action: "copy", takenAt: new Date() } }));
  const settle = (messageId: ChatMessageId, positions: number[]) =>
    inTenant(() => withinTransaction(() => settleConfiguredNotice(messageId, positions.length ? { kind: "outcomes", positions, others: [] } : { kind: "none" })));
  const claim = (messageId: ChatMessageId) => inTenant(async () => {
    const claimed = await claimNotice(messageId);
    return claimed.success ? claimed.data?.notice.kind ?? null : claimed.error.code;
  });
  return { companyId, chatId, orderId, polo, inTenant, addMessage, takeLink, settle, claim, async cleanup() {
    await inTenant(async () => {
      for (const table of ["chatPendings", "chatMessageOutcome", "orderMessage", "orderLinkAction", "orderItem", "order", "chatMessage", "chat", "contact"] as const)
        await (prisma[table] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
      await deleteSeededProducts();
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

const changed = (orderId: string): ChatMessageOutcomes => [{ kind: "changed_after_link", orderId: orderId as never }];

test("a change answered without the link leaves the link cycle open for the next notice", async () => {
  const f = await fixture();
  try {
    await f.takeLink();
    const answered = await f.addMessage(changed(f.orderId));
    expect(await f.settle(answered, [])).toEqual({ success: true, data: null });
    expect(await f.claim(answered)).toBeNull();
    const unanswered = await f.addMessage(changed(f.orderId));
    await f.settle(unanswered, [0]);
    expect(await f.claim(unanswered)).toBe("order_changed_after_link");
    expect(await f.inTenant(() => prisma.orderMessage.findMany({ where: { linkChangeNotice: true }, select: { messageId: true } }))).toEqual([{ messageId: unanswered }]);
  } finally { await f.cleanup(); }
});

test("two changes read together give one changed order notice", async () => {
  const f = await fixture();
  try {
    await f.takeLink();
    const [one, two] = [await f.addMessage(changed(f.orderId)), await f.addMessage(changed(f.orderId))];
    await f.settle(one, [0]);
    await f.settle(two, [0]);
    expect([await f.claim(one), await f.claim(two)]).toEqual(["order_changed_after_link", null]);
  } finally { await f.cleanup(); }
});

test("a failed reply after a pause notice is claimed again, and an undecided message has no notice", async () => {
  const f = await fixture();
  try {
    const message = await f.addMessage([{ kind: "not_identified", source: "photo", identification: null, silent: false }]);
    expect(await f.claim(message)).toBeNull();
    await f.settle(message, [0]);
    expect(await f.claim(message)).toBe("not_identified");
    await f.inTenant(() => withinTransaction(() => settleConfiguredNotice(message, { kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false })));
    expect(await f.claim(message)).toBe("reply_not_sent");
  } finally { await f.cleanup(); }
});

test("reads the pendings, their values with stock and the outcomes a reply is planned from", async () => {
  const f = await fixture();
  try {
    const pendingId = randomUUID() as ChatPendingId;
    const message = await f.addMessage([{ kind: "pending_created", pendingId }, { kind: "variant_missing", productId: f.polo.productId as ProductId, identification: null }]);
    await f.inTenant(async () => {
      await prisma.orderMessage.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      const at = new Date();
      const saved = await withinTransaction(() => saveChatPendings(f.chatId, { readyRemembered: false, pendings: [{ id: pendingId, subject: { kind: "variant", productId: f.polo.productId as ProductId },
        known: {}, quantity: 1 as PositiveInteger, price: null, order: null, lastChangedAt: at, sourceMessageId: message, requestId: pendingId, doubt: null, pointSince: at, acknowledgedAt: null }] }));
      expect(saved.success).toBe(true);
    });
    const state = await f.inTenant(() => readConfiguredReplyState(f.chatId, [message]));
    if (!state.success) throw new Error(state.error.code);
    expect(state.data).toMatchObject({ order: null, unrecognized: 0, link: null, countryLanguage: "es", pendings: [{ id: pendingId, refused: false, quantity: 1 }] });
    expect(state.data.outcomes.get(message)).toHaveLength(2);
    expect(state.data.products.get(f.polo.productId as ProductId)).toMatchObject({ name: "Polo básico", options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ stock: 3 }, { stock: 3 }] });
  } finally { await f.cleanup(); }
});

test("a delivered order push still opens the order after its message is settled again", async () => {
  const f = await fixture();
  try {
    await f.takeLink();
    const message = await f.addMessage(changed(f.orderId));
    await f.settle(message, [0]);
    expect(await f.claim(message)).toBe("order_changed_after_link");
    const target = () => f.inTenant(() => orders.findSellerNoticeTarget(message));
    const opens = { success: true, data: { kind: "order", orderId: f.orderId } };
    await f.settle(message, []);
    expect(await target()).toEqual(opens);
    // The reply at the end of the pause fails: its own notice opens the chat, and the old push still opens the order.
    await f.inTenant(() => withinTransaction(() => settleConfiguredNotice(message, { kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false })));
    expect(await f.claim(message)).toBe("reply_not_sent");
    expect(await target()).toEqual(opens);
  } finally { await f.cleanup(); }
});
