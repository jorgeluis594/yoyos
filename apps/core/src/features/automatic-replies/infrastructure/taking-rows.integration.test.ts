import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { adminSql } from "@core/tests/support/admin-sql";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { findAskedByYoyos } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
import { findReplyById, findSavedReply } from "@core/src/features/automatic-replies/infrastructure/reply-repository";
import { findSentReplies } from "@core/src/features/automatic-replies/infrastructure/sent-reply-repository";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

const pendingIds = { reply: randomUUID(), taking: randomUUID() };
const question = (pendingId: string) => ({ kind: "which_product", pendingId, products: [{ productId: randomUUID(), name: "Polo" }, { productId: randomUUID(), name: "Gorra" }] });
const replyContent = { language: "es", changes: [], unavailable: [], stillMissing: [], complete: null, question: question(pendingIds.reply) };
const takingContent = { language: "es", products: [], stillMissing: [], question: question(pendingIds.taking), missing: ["name"], methods: [], subtotal: { amount: 35, currency: "PEN" },
  discount: null, delivery: null, total: null, paymentMethods: [], list: null, destination: null, dispatch: null } as unknown as TakingContent;

/** Two chats of one business, each with an incoming message. */
async function fixture() {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID();
  const chats: { chatId: ChatId; contactId: string; messageId: string }[] = [];
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Takings", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await adminSql('INSERT INTO "BusinessFeature" ("companyId", "feature", "switchedOnAt") VALUES ($1::uuid, $2, now())', [companyId, "automatic_replies"]);
    for (const account of ["1", "2"]) {
      const contact = await prisma.contact.create({ data: { whatsappAccountId: `${account}@lid`, whatsappLid: `${account}0@lid` } });
      const chat = await prisma.chat.create({ data: { contactId: contact.id } });
      const message = await prisma.chatMessage.create({ data: { id: randomUUID(), chatId: chat.id, externalId: `ext-${account}`, whatsappMessageId: `wa-${account}`,
        direction: "incoming", source: "contact", type: "text", text: "hola", uploadedByUserId: sellerId, sentAt: new Date(), receivedAt: new Date(Date.now() - 3_600_000) } });
      chats.push({ chatId: chat.id as ChatId, contactId: contact.id, messageId: message.id });
    }
  });
  const reply = (chat: (typeof chats)[number], minutesAgo: number) => ({ id: randomUUID(), chatId: chat.chatId, messageId: chat.messageId, content: replyContent, text: "Respuesta",
    writtenBy: "fixed" as const, state: "sent" as const, sentAt: new Date(Date.now() - minutesAgo * 60_000), externalMessageId: `reply-${chat.chatId}` });
  const takingReply = async (chat: (typeof chats)[number], minutesAgo: number) => {
    const taking = await prisma.orderTaking.create({ data: { id: randomUUID(), chatId: chat.chatId, contactId: chat.contactId, handoverMessageId: chat.messageId,
      handedOverAt: new Date(), data: {} } });
    return { id: randomUUID(), chatId: chat.chatId, takingId: taking.id, purpose: "data", content: takingContent as object, text: "Pedido", writtenBy: "ai" as const,
      state: "sent" as const, sentAt: new Date(Date.now() - minutesAgo * 60_000), externalMessageId: `taking-${chat.chatId}` };
  };
  return { companyId, first: chats[0]!, second: chats[1]!, reply, takingReply, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      for (const table of ["buyerReply", "orderTaking", "teamNotice", "chatMessage", "chat", "contact"] as const)
        await (prisma[table] as { deleteMany: () => Promise<unknown> }).deleteMany();
      await adminSql('DELETE FROM "BusinessFeature" WHERE "companyId" = $1::uuid', [companyId]);
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

test("a message of a taking is read next to the replies and its numbered question marks the chat", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      // The newest of the first chat is the taking's, the newest of the second is the reply's.
      await prisma.buyerReply.create({ data: f.reply(f.first, 10) });
      const newer = await f.takingReply(f.first, 5);
      await prisma.buyerReply.create({ data: newer });
      await prisma.buyerReply.create({ data: f.reply(f.second, 5) });
      await prisma.buyerReply.create({ data: { ...await f.takingReply(f.second, 10), messageId: null } });

      const sent = await findSentReplies(f.first.chatId, new Date());
      expect(sent).toMatchObject({ success: true, data: [{ purpose: "data", text: "Pedido" }, { purpose: null, text: "Respuesta" }] });
      expect(await findAskedByYoyos([f.first.chatId, f.second.chatId])).toEqual(ok(new Map([[f.first.chatId, pendingIds.taking], [f.second.chatId, pendingIds.reply]])));
      expect(await findReplyById(newer.id as BuyerReplyId)).toMatchObject({ success: true, data: { purpose: "data", takingId: newer.takingId } });

      // A saved message of a taking is not a saved reply.
      await prisma.buyerReply.updateMany({ where: { id: newer.id }, data: { state: "saved", sentAt: null, externalMessageId: null } });
      expect(await findSavedReply(f.first.chatId)).toEqual(ok(null));
    });
  } finally { await f.cleanup(); }
});

test("a team notice is recorded once for its key", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const notice = { kind: "handover_unclear", data: {}, dedupeKey: "unclear:1", orderId: null, messageId: f.first.messageId as never } as const;
      expect(await recordTeamNotice(notice)).toMatchObject({ success: true, data: expect.any(String) });
      expect(await recordTeamNotice(notice)).toEqual(ok(null));
      expect(await prisma.teamNotice.count()).toBe(1);
    });
  } finally { await f.cleanup(); }
});
