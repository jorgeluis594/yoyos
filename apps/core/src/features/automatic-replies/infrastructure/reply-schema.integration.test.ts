import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";

async function fixture() {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID();
  const orderId = randomUUID();
  const messageIds = [randomUUID(), randomUUID()] as const;
  let chatId = "";
  let contactId = "";
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Replies", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
    contactId = contact.id;
    chatId = (await prisma.chat.create({ data: { contactId } })).id;
    for (const id of messageIds) await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: "incoming",
      source: "contact", type: "text", text: "hola", uploadedByUserId: sellerId, sentAt: new Date(), receivedAt: new Date() } });
    const warehouse = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Principal", nameKey: "principal" } });
    const branch = await prisma.branch.create({ data: { id: randomUUID(), name: "Principal", nameKey: "principal", warehouseId: warehouse.id, isMain: true } });
    await prisma.order.create({ data: { id: orderId, number: 1001, sellerId, branchId: branch.id, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date() } });
  });
  const reply = (messageId: string) => ({ messageId, id: randomUUID(), chatId, content: {}, text: "Listo", writtenBy: "fixed" as const, state: "saved" as const });
  const turn = (messageId: string) => ({ messageId, chatId, reading: {}, state: "open" as const, dueAt: new Date() });
  const linkAction = (action: "copy" | "send") => ({ id: randomUUID(), orderId, userId: null, action, takenAt: new Date() });
  const taking = (over: Readonly<{ orderId?: string | null; finishedAt?: Date }> = {}) => ({ id: randomUUID(), chatId, contactId, orderId, handoverMessageId: messageIds[0],
    handedOverAt: new Date(), data: {}, ...over });
  const takingReply = (takingId: string, over: Readonly<{ purpose?: string; messageId?: string | null; state?: "saved" | "cancelled" }> = {}) =>
    ({ id: randomUUID(), chatId, takingId, purpose: "closing", content: {}, text: "Listo", writtenBy: "fixed" as const, state: "saved" as const,
      ...(over.state === "cancelled" ? { reason: "superseded" as const } : {}), ...over });
  const notice = (dedupeKey: string) => ({ id: randomUUID(), kind: "total_changed", data: {}, orderId, dedupeKey });
  return { companyId, messageIds, orderId, reply, turn, linkAction, taking, takingReply, notice, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.automaticReplySettings.deleteMany();
      await prisma.replyTurn.deleteMany();
      await prisma.buyerReply.deleteMany();
      await prisma.orderTaking.deleteMany();
      await prisma.teamNotice.deleteMany();
      await prisma.providerMessageCount.deleteMany();
      await prisma.orderLinkAction.deleteMany();
      await prisma.order.deleteMany();
      await prisma.branch.deleteMany();
      await prisma.warehouse.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

test("a company never reads or writes another's settings, turns or replies", async () => {
  const one = await fixture();
  const other = await fixture();
  try {
    await withTenantIsolation(one.companyId, async () => {
      await prisma.automaticReplySettings.create({ data: { pauseMinutes: 45 } });
      await prisma.buyerReply.create({ data: one.reply(one.messageIds[0]) });
      await prisma.replyTurn.create({ data: one.turn(one.messageIds[0]) });
      expect(await findReplySettings(one.companyId)).toEqual(ok({ mode: "takes_order", switchedOnAt: null, keyword: null, pauseMinutes: 45 }));
    });
    await withTenantIsolation(other.companyId, async () => {
      expect(await findReplySettings(one.companyId)).toEqual(ok(null));
      expect([await prisma.automaticReplySettings.count(), await prisma.replyTurn.count(), await prisma.buyerReply.count()]).toEqual([0, 0, 0]);
      expect((await prisma.automaticReplySettings.updateMany({ data: { pauseMinutes: 5 } })).count).toBe(0);
      expect((await prisma.replyTurn.deleteMany()).count).toBe(0);
      expect((await prisma.buyerReply.deleteMany()).count).toBe(0);
      await expect(prisma.automaticReplySettings.create({ data: { companyId: one.companyId } })).rejects.toThrow();
      await expect(prisma.replyTurn.create({ data: { ...one.turn(one.messageIds[1]), companyId: one.companyId } })).rejects.toThrow();
      await expect(prisma.buyerReply.create({ data: { ...one.reply(one.messageIds[1]), companyId: one.companyId } })).rejects.toThrow();
    });
  } finally { await one.cleanup(); await other.cleanup(); }
});

test("a chat keeps at most one reply waiting to leave, and only a sent link may have no person", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      await prisma.buyerReply.create({ data: f.reply(f.messageIds[0]) });
      await expect(prisma.buyerReply.create({ data: f.reply(f.messageIds[1]) })).rejects.toMatchObject({ code: "P2002" });
      await prisma.buyerReply.updateMany({ data: { state: "cancelled", reason: "superseded" } });
      await prisma.buyerReply.create({ data: f.reply(f.messageIds[1]) });

      await prisma.orderLinkAction.create({ data: f.linkAction("send") });
      await expect(prisma.orderLinkAction.create({ data: f.linkAction("copy") })).rejects.toThrow("OrderLinkAction_user_unless_sent");
    });
  } finally { await f.cleanup(); }
});

test("the rows reject a state that does not match its data", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      await expect(prisma.automaticReplySettings.create({ data: { pauseMinutes: 1441 } })).rejects.toThrow("AutomaticReplySettings_pauseMinutes_range");
      await expect(prisma.replyTurn.create({ data: { ...f.turn(f.messageIds[0]), dueAt: null } })).rejects.toThrow("ReplyTurn_dueAt_until_closed");
      await expect(prisma.replyTurn.create({ data: { ...f.turn(f.messageIds[0]), state: "replied" } })).rejects.toThrow("ReplyTurn_replied_has_reply");
      await expect(prisma.buyerReply.create({ data: { ...f.reply(f.messageIds[0]), state: "not_sent", reason: "seller_wrote" } })).rejects.toThrow("BuyerReply_reason_matches_state");
      await expect(prisma.buyerReply.create({ data: { ...f.reply(f.messageIds[0]), state: "sent" } })).rejects.toThrow("BuyerReply_sentAt_when_sent");
      const dueCompanies = () => systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT * FROM automatic_replies_companies_with_due_turns(now() + interval '1 minute') AS due("companyId")`;
      expect(await dueCompanies()).not.toContainEqual({ companyId: f.companyId });
      await prisma.replyTurn.create({ data: f.turn(f.messageIds[0]) });
      expect(await dueCompanies()).toContainEqual({ companyId: f.companyId });
    });
  } finally { await f.cleanup(); }
});

test("with company A's context, takings, notices and counts of B are not visible", async () => {
  const one = await fixture();
  const other = await fixture();
  try {
    const counted = { externalNumberId: "1", month: "2026-12", sent: 1 };
    await withTenantIsolation(one.companyId, async () => {
      await prisma.orderTaking.create({ data: one.taking() });
      await prisma.teamNotice.create({ data: one.notice("total") });
      await prisma.providerMessageCount.create({ data: counted });
    });
    await withTenantIsolation(other.companyId, async () => {
      expect([await prisma.orderTaking.count(), await prisma.teamNotice.count(), await prisma.providerMessageCount.count()]).toEqual([0, 0, 0]);
      expect((await prisma.orderTaking.updateMany({ data: { dueAt: new Date() } })).count).toBe(0);
      expect((await prisma.teamNotice.deleteMany()).count).toBe(0);
      expect((await prisma.providerMessageCount.deleteMany()).count).toBe(0);
      await expect(prisma.orderTaking.create({ data: { ...one.taking(), companyId: one.companyId } })).rejects.toThrow();
      await expect(prisma.teamNotice.create({ data: { ...one.notice("other"), companyId: one.companyId } })).rejects.toThrow();
      await expect(prisma.providerMessageCount.create({ data: { ...counted, month: "2027-01", companyId: one.companyId } })).rejects.toThrow();
    });
  } finally { await one.cleanup(); await other.cleanup(); }
});

test("a taking has one closing, a chat one unfinished taking without order, and a message a buyer message or a taking", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const { id: takingId } = await prisma.orderTaking.create({ data: f.taking() });
      await prisma.buyerReply.create({ data: f.takingReply(takingId, { state: "cancelled" }) });
      await prisma.buyerReply.create({ data: f.takingReply(takingId) });
      await prisma.buyerReply.updateMany({ where: { state: "saved" }, data: { state: "in_doubt" } });
      await expect(prisma.buyerReply.create({ data: f.takingReply(takingId) })).rejects.toMatchObject({ code: "P2002" });
      await prisma.buyerReply.create({ data: f.takingReply(takingId, { purpose: "total" }) });

      await prisma.orderTaking.create({ data: f.taking({ orderId: null }) });
      await expect(prisma.orderTaking.create({ data: f.taking({ orderId: null }) })).rejects.toMatchObject({ code: "P2002" });
      await prisma.orderTaking.create({ data: f.taking({ orderId: null, finishedAt: new Date() }) });
      await expect(prisma.orderTaking.create({ data: f.taking() })).rejects.toMatchObject({ code: "P2002" });
      await expect(prisma.orderTaking.updateMany({ where: { finishedAt: { not: null } }, data: { dueAt: new Date() } })).rejects.toThrow("OrderTaking_finished_is_not_due");

      const loose = f.reply(f.messageIds[0]);
      await expect(prisma.buyerReply.create({ data: { ...loose, messageId: null, state: "cancelled", reason: "superseded" } })).rejects.toThrow("BuyerReply_message_or_taking");
      await expect(prisma.buyerReply.create({ data: { ...loose, takingId, state: "cancelled", reason: "superseded" } })).rejects.toThrow("BuyerReply_purpose_with_taking");

      await prisma.teamNotice.create({ data: f.notice("total") });
      await expect(prisma.teamNotice.create({ data: f.notice("total") })).rejects.toMatchObject({ code: "P2002" });
    });
  } finally { await f.cleanup(); }
});

test("a message not sent admits the monthly limit, also one that had been sent", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      await prisma.buyerReply.create({ data: { ...f.reply(f.messageIds[0]), state: "not_sent", reason: "monthly_limit" } });
      await prisma.buyerReply.create({ data: { ...f.reply(f.messageIds[1]), state: "sent", sentAt: new Date(), externalMessageId: "wa-1" } });
      await prisma.buyerReply.updateMany({ where: { state: "sent" }, data: { state: "not_sent", reason: "refused", sentAt: null } });
      expect(await prisma.buyerReply.count({ where: { state: "not_sent", sentAt: null } })).toBe(2);
      await expect(prisma.buyerReply.updateMany({ data: { state: "cancelled", reason: "monthly_limit" } })).rejects.toThrow("BuyerReply_reason_matches_state");
    });
  } finally { await f.cleanup(); }
});

test("the minute job learns of a company with a due taking or a notice unsent for a minute", async () => {
  const f = await fixture();
  const due = (inSeconds: number) => systemPrisma.$queryRaw<{ companyId: string }[]>`
    SELECT * FROM automatic_replies_companies_with_due_turns(now() + make_interval(secs => ${inSeconds})) AS due("companyId")`;
  const mine = { companyId: f.companyId };
  try {
    await withTenantIsolation(f.companyId, async () => {
      await prisma.teamNotice.create({ data: f.notice("total") });
      expect(await due(0)).not.toContainEqual(mine);
      expect(await due(90)).toContainEqual(mine);
      await prisma.teamNotice.updateMany({ data: { sentAt: new Date() } });
      expect(await due(90)).not.toContainEqual(mine);
      await prisma.orderTaking.create({ data: { ...f.taking(), dueAt: new Date() } });
      expect(await due(5)).toContainEqual(mine);
    });
  } finally { await f.cleanup(); }
});
