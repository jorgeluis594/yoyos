import { log } from "@core/src/shared/infrastructure/logger";
import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma, withLockedForUpdate } from "@core/src/shared/infrastructure/persistance";
import type { WhatsAppContactRepository } from "@core/src/features/contacts/application/ensure-whatsapp-contact";
import { type ContactReport, type CustomerId, validWhatsAppLid, type WhatsAppContact } from "@core/src/features/contacts/domain/contact";
import { Prisma } from "@prisma/client";
import type { ContactIdentity, FindContactNamesError } from "@core/src/features/contacts/application/find-contact-names";
import type { WhatsAppAccountId, WhatsAppChatId } from "@core/src/features/chats/domain/mobile-message";

function isPersistenceFailure(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError
    || cause instanceof Prisma.PrismaClientUnknownRequestError
    || cause instanceof Prisma.PrismaClientInitializationError;
}

type ContactRow = { id: string; whatsappAccountId: string | null; whatsappLid: string | null; createdAt: Date; updatedAt: Date };

export function mapWhatsAppContact(contact: ContactRow): WhatsAppContact | null {
  // A contact only the provider knows has neither: this reader does not handle it yet.
  return contact.whatsappAccountId !== null && validWhatsAppLid(contact.whatsappAccountId) && contact.whatsappLid !== null && validWhatsAppLid(contact.whatsappLid)
    ? { id: contact.id, whatsappAccountId: contact.whatsappAccountId, whatsappLid: contact.whatsappLid, createdAt: contact.createdAt, updatedAt: contact.updatedAt } : null;
}

export const whatsappContactRepository: WhatsAppContactRepository = {
  async insertIfAbsent(input) {
    try {
      await prisma.$executeRaw`
        INSERT INTO "Contact" ("id", "companyId", "whatsappAccountId", "whatsappLid", "createdAt", "updatedAt")
        VALUES (${randomUUID()}::uuid, ${input.companyId}::uuid, ${input.whatsappAccountId}, ${input.whatsappLid}, now(), now())
        ON CONFLICT ("companyId", "whatsappAccountId", "whatsappLid") DO NOTHING
      `;
      const contact = await prisma.contact.findFirst({ where: {
        companyId: input.companyId, whatsappAccountId: input.whatsappAccountId, whatsappLid: input.whatsappLid,
      } });
      if (!contact) return err({ code: "INVALID_STORED_DATA", message: "Contact insert was not visible" });
      const mapped = mapWhatsAppContact(contact);
      return mapped ? ok(mapped) : err({ code: "INVALID_STORED_DATA", message: "Invalid contact" });
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_ensure_whatsapp_lid_contact", err: cause }, "unable_to_ensure_whatsapp_lid_contact");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to ensure contact" });
    }
  },
};

export type MessageCustomer = Readonly<{ customerId: CustomerId; contactId: string; customer: Readonly<{ name: string | null; phone: string | null }> }>;

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type ContactNotFound = Readonly<{ code: "CONTACT_NOT_FOUND"; message: string }>;

type LockedContact = { id: string; customerId: string | null };

/** Requires an active transaction: the row lock serializes concurrent messages of the same contact. */
export async function ensureCustomerForContact(contactId: string): Promise<Result<MessageCustomer, PersistenceError | ContactNotFound>> {
  try {
    return await withLockedForUpdate<LockedContact, Result<MessageCustomer, ContactNotFound>>(
      getCompanyId(),
      Prisma.sql`SELECT "id", "customerId" FROM "Contact" WHERE "id" = ${contactId}::uuid`,
      async (contact) => {
        if (!contact) return err({ code: "CONTACT_NOT_FOUND" as const, message: "Contact not found" });
        if (!contact.customerId) {
          const customerId = randomUUID();
          await prisma.customer.create({ data: { id: customerId, createdAt: new Date() } });
          await prisma.contact.update({ where: { id: contact.id }, data: { customerId } });
          return ok({ customerId: customerId as CustomerId, contactId: contact.id, customer: { name: null, phone: null } });
        }
        // The contact row is the one locked: the customer is read by primary key afterwards, unlocked.
        const customer = await prisma.customer.findFirst({ where: { id: contact.customerId, companyId: getCompanyId() }, select: { name: true, phone: true } });
        return ok({ customerId: contact.customerId as CustomerId, contactId: contact.id, customer: { name: customer?.name ?? null, phone: customer?.phone ?? null } });
      },
    );
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_ensure_customer_for_contact", err: cause }, "unable_to_ensure_customer_for_contact");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to ensure customer" });
  }
}

/** Requires an active transaction. Serializes the messages of one contact without creating a customer: a message that creates no order must leave none behind. */
export async function lockContact(contactId: string): Promise<Result<null, PersistenceError | ContactNotFound>> {
  try {
    return await withLockedForUpdate<LockedContact, Result<null, ContactNotFound>>(
      getCompanyId(),
      Prisma.sql`SELECT "id", "customerId" FROM "Contact" WHERE "id" = ${contactId}::uuid`,
      (contact) => contact ? ok(null) : err({ code: "CONTACT_NOT_FOUND" as const, message: "Contact not found" }),
    );
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_lock_contact", err: cause }, "unable_to_lock_contact");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to lock contact" });
  }
}

/** Requires the contact lock the caller took first. Moves the contact only while it is still tied to `from`, so a concurrent move is never overwritten. */
export async function moveContactToCustomer(input: Readonly<{ contactId: string; from: CustomerId; to: CustomerId }>): Promise<Result<Readonly<{ moved: boolean }>, PersistenceError>> {
  try {
    const moved = await prisma.contact.updateMany({ where: { id: input.contactId, customerId: input.from }, data: { customerId: input.to } });
    return ok({ moved: moved.count === 1 });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_move_contact_to_customer", err: cause }, "unable_to_move_contact_to_customer");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to move contact" });
  }
}

/**
 * Requires the caller's transaction. One guarded UPDATE: a reported value replaces the stored one and an absent value never erases it.
 * An unchanged report writes nothing and takes no row lock. Never logs the number or the username.
 */
export async function recordContactDetails(contactId: string, report: ContactReport): Promise<Result<Readonly<{ changed: boolean }>, PersistenceError>> {
  const phone = report.phone ?? null;
  const username = report.username ?? null;
  try {
    const rows = await prisma.$executeRaw`
      UPDATE "Contact"
      SET "phone" = COALESCE(${phone}, "phone"), "username" = COALESCE(${username}, "username"), "updatedAt" = now()
      WHERE "id" = ${contactId}::uuid
        AND ("phone" IS DISTINCT FROM COALESCE(${phone}, "phone") OR "username" IS DISTINCT FROM COALESCE(${username}, "username"))
    `;
    const changed = rows > 0;
    if (changed) log.debug({ event: "contact_details_recorded", companyId: getCompanyId(), contactId, phoneReported: phone !== null, usernameReported: username !== null }, "contact_details_recorded");
    return ok({ changed });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_record_contact_details", companyId: getCompanyId(), contactId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_record_contact_details");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record contact details" });
  }
}

/** The company's contacts among these identities with their customer link, in one statement on the `(companyId, whatsappAccountId, whatsappLid)` unique key; unknown identities are absent. */
export async function findContacts(contacts: readonly ContactIdentity[]): Promise<Result<readonly (ContactIdentity & Readonly<{ customerId: CustomerId | null }>)[], FindContactNamesError>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ whatsappAccountId: string; whatsappLid: string; customerId: string | null }>>`
      SELECT c."whatsappAccountId", c."whatsappLid", c."customerId"
      FROM unnest(${contacts.map((contact) => contact.accountId)}::text[], ${contacts.map((contact) => contact.chatId)}::text[]) AS k("accountId", "lid")
      JOIN "Contact" c ON c."companyId" = ${getCompanyId()}::uuid AND c."whatsappAccountId" = k."accountId" AND c."whatsappLid" = k."lid"`;
    return ok(rows.map((row) => ({ accountId: row.whatsappAccountId as WhatsAppAccountId, chatId: row.whatsappLid as WhatsAppChatId, customerId: row.customerId as CustomerId | null })));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_contact_names", stage: "contacts", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_contact_names");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read contacts" });
  }
}
