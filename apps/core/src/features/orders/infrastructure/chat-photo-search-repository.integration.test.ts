import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { findPhotoSearches, insertPhotoSearch } from "@core/src/features/orders/infrastructure/chat-photo-search-repository";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { PhotoSearch } from "@core/src/features/products/domain/photo-search";

async function fixture() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const messageId = randomUUID() as ChatMessageId;
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Outcomes", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
    const chat = await prisma.chat.create({ data: { contactId: contact.id } });
    await prisma.chatMessage.create({ data: { id: messageId, chatId: chat.id, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: "incoming",
      source: "contact", type: "text", text: "hola", uploadedByUserId: sellerId, sentAt: new Date(), receivedAt: new Date() } });
  });
  return { companyId, messageId, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessageOutcome.deleteMany();
      await prisma.chatPhotoSearch.deleteMany();
      await prisma.chatPendings.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

const search = { result: "found", seen: "Polo negro", otherMatter: false, askedValues: [{ attribute: "color", value: "blanco", inPhoto: "no" }],
  products: [{ productId: randomUUID(), role: "shown", confidence: 0.9, shows: [] }, { productId: randomUUID(), role: "same_model", confidence: 0.85, shows: [0] }] } as unknown as PhotoSearch;

test("reads what a message's photo showed, and only inside its company", async () => {
  const one = await fixture();
  const other = await fixture();
  try {
    await withTenantIsolation(one.companyId, async () => {
      expect(await withinTransaction(() => insertPhotoSearch(one.messageId, search))).toEqual({ success: true, data: null });
      expect(await findPhotoSearches([one.messageId])).toEqual({ success: true, data: new Map([[one.messageId, search]]) });
    });
    await withTenantIsolation(other.companyId, async () => {
      expect(await findPhotoSearches([one.messageId])).toEqual({ success: true, data: new Map() });
      expect(await insertPhotoSearch(one.messageId, search)).toMatchObject({ success: false });
    });
  } finally { await one.cleanup(); await other.cleanup(); }
});

test("a transaction that fails keeps no photo search, and deleting the message deletes its search", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      await expect(withinTransaction(async () => {
        await insertPhotoSearch(f.messageId, search);
        throw new Error("later step failed");
      })).rejects.toThrow("later step failed");
      expect(await prisma.chatPhotoSearch.count()).toBe(0);

      await insertPhotoSearch(f.messageId, search);
      await prisma.chatMessage.delete({ where: { id: f.messageId } });
      expect(await prisma.chatPhotoSearch.count()).toBe(0);
    });
  } finally { await f.cleanup(); }
});

test("reads a stored search that does not match the schema as invalid stored data", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      await prisma.$executeRaw`INSERT INTO "ChatPhotoSearch" ("companyId", "messageId", "result", "askedValues", "products", "otherMatter")
        VALUES (${f.companyId}::uuid, ${f.messageId}::uuid, 'found', ${JSON.stringify([{ value: 1 }])}::jsonb, '[]'::jsonb, false)`;
      expect(await findPhotoSearches([f.messageId])).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
    });
  } finally { await f.cleanup(); }
});
