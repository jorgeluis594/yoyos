import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { findRecentPhotoProducts } from "@core/src/features/orders/infrastructure/recent-photo-products";
import type { ProductId } from "@core/src/features/products/domain/product";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

afterAll(() => systemPrisma.$disconnect());

const minute = 60_000;
const missingVariant = (productId: string, method: "visual" | "text" | null): ChatMessageOutcomes =>
  [{ kind: "variant_missing", productId: productId as ProductId, identification: method ? { method, productId: productId as ProductId, confidence: 0.9 } : null }];
const addedBy = (productId: string, method: "visual" | "text" = "visual"): ChatMessageOutcomes =>
  [{ kind: "added", variantId: randomUUID() as never, quantity: 1 as never, identification: { method, productId: productId as ProductId, confidence: 0.9 } }];

async function company() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const chats: ChatId[] = [];
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Recent photos", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    for (let index = 0; index < 2; index += 1) {
      const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
      chats.push((await prisma.chat.create({ data: { contactId: contact.id } })).id as ChatId);
    }
  });
  const add = (chatId: ChatId, outcomes: ChatMessageOutcomes, ageMinutes: number, photo = true) => withTenantIsolation(companyId, async () => {
    const id = randomUUID();
    const image = photo ? await prisma.image.create({ data: { storageKey: `k-${id}` } }) : null;
    await prisma.chatMessage.create({ data: { id, chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: "incoming", source: "contact", type: photo ? "image" : "text",
      text: photo ? null : "hola", uploadedByUserId: sellerId, sentAt: new Date(), receivedAt: new Date(), ...(image ? { imageId: image.id } : {}) } });
    await prisma.chatMessageOutcome.create({ data: { messageId: id, outcomes: outcomes as never, createdAt: new Date(Date.now() - ageMinutes * minute) } });
  });
  return { companyId, chats, add, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessageOutcome.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.image.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

test("recent photo products include products another chat of the company added by photo or left without a variant in the window and exclude the same chat, other companies and older ones", async () => {
  const [mine, other] = [await company(), await company()];
  const [here, elsewhere] = mine.chats as [ChatId, ChatId];
  const [recent, same, old, byText, otherCompany, missing, missingNoId, missingText] = Array.from({ length: 8 }, () => randomUUID());
  try {
    await mine.add(elsewhere, addedBy(recent!), 5);
    await mine.add(here, addedBy(same!), 5);
    await mine.add(elsewhere, addedBy(old!), 20);
    await mine.add(elsewhere, addedBy(byText!, "text"), 5, false);
    await other.add(other.chats[0]!, addedBy(otherCompany!), 5);
    await mine.add(elsewhere, missingVariant(missing!, "visual"), 4);
    await mine.add(elsewhere, missingVariant(missingNoId!, null), 4);
    await mine.add(elsewhere, missingVariant(missingText!, "text"), 4);

    const found = await withTenantIsolation(mine.companyId, () => findRecentPhotoProducts(here, new Date(Date.now() - 10 * minute)));

    expect(found).toEqual({ success: true, data: [missing, recent] });
  } finally {
    await mine.cleanup();
    await other.cleanup();
  }
});

test("recent photo products keep the newest ten distinct products", async () => {
  const mine = await company();
  const [here, elsewhere] = mine.chats as [ChatId, ChatId];
  const ids = Array.from({ length: 12 }, () => randomUUID());
  try {
    for (const [index, productId] of ids.entries()) await mine.add(elsewhere, addedBy(productId), index + 1);
    await mine.add(elsewhere, addedBy(ids[0]!), 13);

    const found = await withTenantIsolation(mine.companyId, () => findRecentPhotoProducts(here, new Date(Date.now() - 30 * minute)));

    expect(found).toEqual({ success: true, data: ids.slice(0, 10) });
  } finally {
    await mine.cleanup();
  }
});
