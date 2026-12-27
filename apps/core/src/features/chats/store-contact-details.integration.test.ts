import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { storeOnce } from "@core/src/features/chats/store-mobile-message";
import type { ChatMessageId, CompanyId, NewMobileMessage } from "@core/src/features/chats/domain/mobile-message";
import type { ContactReport, ContactUsername } from "@core/src/features/contacts";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

async function withCompany<T>(run: (companyId: string) => Promise<T>): Promise<T> {
  const companyId = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Contact details", country: "PE" } }));
  try { return await run(companyId); } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  }
}

const phone = (value: string) => value as PhoneNumber;
const username = (value: string) => value as ContactUsername;

function message(companyId: string, chat: string, protocol: string, contact: ContactReport): NewMobileMessage {
  return {
    id: randomUUID() as ChatMessageId, companyId: companyId as CompanyId, uploadedByUserId: "u", registeredBySessionId: "s", receivedAt: new Date(),
    externalId: `wa-message:v1:${Buffer.from(JSON.stringify(["123@lid", chat, protocol])).toString("base64url")}`, accountId: "123@lid", remoteChatId: chat, whatsappMessageId: protocol, direction: "incoming", sentAt: new Date(), contact, history: false,
    content: { type: "text", text: "hola" },
  } as unknown as NewMobileMessage;
}

const contactOf = (companyId: string, chat: string) => withTenantIsolation(companyId, async () =>
  await prisma.contact.findFirstOrThrow({ where: { companyId, whatsappLid: chat }, select: { phone: true, username: true } }));

test("a message with a contact number stores it on the contact", async () => {
  await withCompany(async (companyId) => {
    expect((await storeOnce(message(companyId, "456@lid", "a", { phone: phone("+51987654321") }))).success).toBe(true);
    expect(await contactOf(companyId, "456@lid")).toEqual({ phone: "+51987654321", username: null });
  });
});

test("a later message without a number keeps the stored number", async () => {
  await withCompany(async (companyId) => {
    await storeOnce(message(companyId, "456@lid", "a", { phone: phone("+51987654321") }));
    await storeOnce(message(companyId, "456@lid", "b", {}));
    await storeOnce(message(companyId, "456@lid", "c", { username: username("carla.rios") }));
    expect(await contactOf(companyId, "456@lid")).toEqual({ phone: "+51987654321", username: "carla.rios" });
  });
});

test("a later report replaces the number and the username", async () => {
  await withCompany(async (companyId) => {
    await storeOnce(message(companyId, "456@lid", "a", { phone: phone("+51987654321"), username: username("carla.rios") }));
    await storeOnce(message(companyId, "456@lid", "b", { phone: phone("+51911222333"), username: username("carla.rios2") }));
    expect(await contactOf(companyId, "456@lid")).toEqual({ phone: "+51911222333", username: "carla.rios2" });
  });
});

test("two contacts reported with the same number stay two contacts", async () => {
  await withCompany(async (companyId) => {
    await storeOnce(message(companyId, "456@lid", "a", { phone: phone("+51987654321") }));
    await storeOnce(message(companyId, "789@lid", "b", { phone: phone("+51987654321") }));
    const rows = await withTenantIsolation(companyId, async () => await prisma.contact.findMany({ where: { companyId } }));
    expect(rows).toHaveLength(2);
    expect(await withTenantIsolation(companyId, async () => await prisma.chat.count({ where: { companyId } }))).toBe(2);
  });
});

test("a duplicate message post refreshes the contact details", async () => {
  await withCompany(async (companyId) => {
    await storeOnce(message(companyId, "456@lid", "a", { phone: phone("+51987654321") }));
    const duplicate = await storeOnce(message(companyId, "456@lid", "a", { phone: phone("+51911222333") }));
    expect(duplicate).toMatchObject({ success: true, data: { created: false } });
    expect(await contactOf(companyId, "456@lid")).toMatchObject({ phone: "+51911222333" });
  });
});
