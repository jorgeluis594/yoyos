import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { ensureWhatsAppContact } from "@core/src/features/contacts";
import { ensureCustomerForContact, lockContact } from "@core/src/features/contacts/infrastructure/contact-repository";
import { moveContactToCustomer } from "@core/src/features/contacts/composition";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";

const companyA = randomUUID();
const companyB = randomUUID();
const account = "123@lid";
const lid = "456@lid";

test("LID contacts remain tenant scoped and cannot become sale buyers without a phone", async () => {
  const cleanup = (companyId: string) => withTenantIsolation(companyId, async () => {
    await prisma.chatMessage.deleteMany({ where: { companyId } });
    await prisma.chat.deleteMany({ where: { companyId } });
    await prisma.contact.deleteMany({ where: { companyId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  try {
    for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "LID test", country: "PE" } }));
    expect(await withTenantIsolation(companyA, () => ensureWhatsAppContact({ companyId: companyA, whatsappAccountId: "123@c.us", whatsappLid: lid })))
      .toMatchObject({ success: false, error: { code: "INVALID_CONTACT" } });
    const first = await withTenantIsolation(companyA, () => ensureWhatsAppContact({ companyId: companyA, whatsappAccountId: account, whatsappLid: lid }));
    expect(first).toMatchObject({ success: true, data: { whatsappAccountId: account, whatsappLid: lid } });
    if (!first.success) return;
    expect(await withTenantIsolation(companyA, () => ensureWhatsAppContact({ companyId: companyA, whatsappAccountId: account, whatsappLid: lid })))
      .toMatchObject({ success: true, data: { id: first.data.id } });
    expect(await withTenantIsolation(companyA, () => ensureWhatsAppContact({ companyId: companyA, whatsappAccountId: "789@lid", whatsappLid: lid })))
      .toMatchObject({ success: true, data: { whatsappAccountId: "789@lid" } });
    const other = await withTenantIsolation(companyB, () => ensureWhatsAppContact({ companyId: companyB, whatsappAccountId: account, whatsappLid: lid }));
    expect(other).toMatchObject({ success: true, data: { whatsappAccountId: account } });
    if (other.success) expect(other.data.id).not.toBe(first.data.id);
    await withTenantIsolation(companyA, async () => {
      expect(await prisma.contact.count()).toBe(2);
      expect(await prisma.contact.findFirst({ where: { id: other.success ? other.data.id : "" } })).toBeNull();
      await expect(prisma.contact.create({ data: { whatsappAccountId: account, whatsappLid: lid } })).rejects.toThrow();

      const chat = await prisma.chat.create({ data: { contactId: first.data.id } });
      const base = { chatId: chat.id, externalId: "same-native-id", direction: "incoming" as const,
        source: "contact" as const, sentAt: new Date(0), receivedAt: new Date() };
      await prisma.chatMessage.create({ data: { ...base, type: "text", text: "first", whatsappMessageId: "protocol-1", uploadedByUserId: "uploader" } });
      await expect(prisma.chatMessage.create({ data: { ...base, externalId: "different-native-id", type: "text", text: "repeat",
        whatsappMessageId: "protocol-1", uploadedByUserId: "uploader" } })).rejects.toThrow();
      await expect(prisma.chatMessage.create({ data: { ...base, externalId: "image-without-image", type: "image",
        whatsappMessageId: "protocol-2", uploadedByUserId: "uploader" } })).rejects.toThrow(/ChatMessage_content_check/);
    });
  } finally {
    await cleanup(companyA);
    await cleanup(companyB);
  }
});

async function customerFixture() {
  const [companyId, otherCompanyId] = [randomUUID(), randomUUID()];
  for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: "Customer test", country: "PE" } }));
  return { companyId, otherCompanyId, cleanup: async () => {
    for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => {
      await prisma.contact.deleteMany({ where: { companyId: id } });
      await prisma.customer.deleteMany({ where: { companyId: id } });
      await prisma.company.deleteMany({ where: { id } });
    });
  } };
}

test("ensureCustomerForContact creates and links an empty customer", async () => {
  const f = await customerFixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
      const result = await withinTransaction(() => ensureCustomerForContact(contact.id));
      expect(result).toMatchObject({ success: true, data: { contactId: contact.id } });
      const linked = await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } });
      expect(linked.customerId).toBe(result.success ? result.data.customerId : null);
      expect(await prisma.customer.count()).toBe(1);
    });
  } finally { await f.cleanup(); }
});

test("ensureCustomerForContact returns the existing customer without creating another", async () => {
  const f = await customerFixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const customer = await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date() } });
      const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid", customerId: customer.id } });
      const result = await withinTransaction(() => ensureCustomerForContact(contact.id));
      expect(result).toMatchObject({ success: true, data: { customerId: customer.id, contactId: contact.id } });
      expect(await prisma.customer.count()).toBe(1);
    });
  } finally { await f.cleanup(); }
});

test("two concurrent calls create one customer", async () => {
  const f = await customerFixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
      const results = await Promise.all([1, 2, 3].map(() => withTenantIsolation(f.companyId, () => withinTransaction(() => ensureCustomerForContact(contact.id)))));
      const ids = new Set(results.map((result: (typeof results)[number]) => result.success ? result.data.customerId : result.error.code));
      expect(ids.size).toBe(1);
      expect(await prisma.customer.count()).toBe(1);
    });
  } finally { await f.cleanup(); }
});

test("returns CONTACT_NOT_FOUND for a contact of another company", async () => {
  const f = await customerFixture();
  try {
    const foreign = await withTenantIsolation(f.otherCompanyId, async () => await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } }));
    await withTenantIsolation(f.companyId, async () => {
      expect(await withinTransaction(() => ensureCustomerForContact(foreign.id))).toMatchObject({ success: false, error: { code: "CONTACT_NOT_FOUND" } });
      expect(await withinTransaction(() => ensureCustomerForContact(randomUUID()))).toMatchObject({ success: false, error: { code: "CONTACT_NOT_FOUND" } });
    });
    expect(await withTenantIsolation(f.otherCompanyId, async () => await prisma.customer.count())).toBe(0);
  } finally { await f.cleanup(); }
});

test("lockContact locks the contact without creating a customer", async () => {
  const f = await customerFixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
      expect(await withinTransaction(() => lockContact(contact.id))).toEqual({ success: true, data: null });
      expect(await prisma.customer.count()).toBe(0);
      expect((await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).customerId).toBeNull();
    });
  } finally { await f.cleanup(); }
});

test("lockContact returns CONTACT_NOT_FOUND for a contact of another company", async () => {
  const f = await customerFixture();
  try {
    const foreign = await withTenantIsolation(f.otherCompanyId, async () => await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } }));
    await withTenantIsolation(f.companyId, async () => {
      expect(await withinTransaction(() => lockContact(foreign.id))).toMatchObject({ success: false, error: { code: "CONTACT_NOT_FOUND" } });
    });
  } finally { await f.cleanup(); }
});

test("moveContactToCustomer moves a contact only while it is still tied to the expected customer", async () => {
  const f = await customerFixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const [from, to, other] = await Promise.all([1, 2, 3].map(() => prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date() } })));
      const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid", customerId: from.id } });
      const brand = (id: string) => id as CustomerId;
      const locked = await withinTransaction(async () => {
        const lock = await lockContact(contact.id);
        if (!lock.success) return lock;
        return moveContactToCustomer({ contactId: contact.id, from: brand(from.id), to: brand(to.id) });
      });
      expect(locked).toEqual({ success: true, data: { moved: true } });
      expect((await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).customerId).toBe(to.id);
      const stale = await withinTransaction(() => moveContactToCustomer({ contactId: contact.id, from: brand(from.id), to: brand(other.id) }));
      expect(stale).toEqual({ success: true, data: { moved: false } });
      expect((await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).customerId).toBe(to.id);
    });
  } finally { await f.cleanup(); }
});

async function insertContact(data: { phone?: string; username?: string }) {
  const companyId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Contact details", country: "PE" } });
  });
  try {
    return await withTenantIsolation(companyId, async () => await prisma.contact.create({ data: { whatsappAccountId: "9@lid", whatsappLid: `${randomUUID().slice(0, 8)}@lid`, ...data } }));
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  }
}

test("the database rejects a contact phone without plus sign", async () => {
  await expect(insertContact({ phone: "51987654321" })).rejects.toThrow(/Contact_phone_check/);
  await expect(insertContact({ phone: "+51987654321" })).resolves.toMatchObject({ phone: "+51987654321" });
});

test("the database rejects a username longer than 64 bytes", async () => {
  await expect(insertContact({ username: "a".repeat(65) })).rejects.toThrow();
  await expect(insertContact({ username: "ñ".repeat(33) })).rejects.toThrow(/Contact_username_check/);
  await expect(insertContact({ username: "@carla" })).rejects.toThrow(/Contact_username_check/);
  await expect(insertContact({ username: "carla rios" })).rejects.toThrow(/Contact_username_check/);
  await expect(insertContact({ username: "a".repeat(64) })).resolves.toMatchObject({ username: "a".repeat(64) });
});
