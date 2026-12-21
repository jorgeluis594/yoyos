import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WhatsAppAccountId, WhatsAppChatId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";

export type ContactIdentity = Readonly<{ accountId: WhatsAppAccountId; chatId: WhatsAppChatId }>;
export type FindContactNamesInput = Readonly<{ contacts: readonly ContactIdentity[] }>;
export type ContactName = ContactIdentity & Readonly<{ customerName: string | null }>;
export type FindContactNamesError = Readonly<{ code: "INVALID_INPUT" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type FindContactNamesDependencies = Readonly<{
  /** The company's contacts among these identities with their customer link; unknown identities are absent. */
  findContacts: (contacts: readonly ContactIdentity[]) => Promise<Result<readonly (ContactIdentity & Readonly<{ customerId: CustomerId | null }>)[], FindContactNamesError>>;
  /** Current names by customer id; a nameless customer maps to null, a missing one is absent. */
  findCustomerNames: (ids: readonly CustomerId[]) => Promise<Result<ReadonlyMap<CustomerId, string | null>, FindContactNamesError>>;
}>;

const maxContacts = 500;

/** The customer name of each known WhatsApp contact: two batched reads, never one per contact. */
export async function findContactNames(input: FindContactNamesInput, deps: FindContactNamesDependencies): Promise<Result<readonly ContactName[], FindContactNamesError>> {
  const unique = [...new Map(input.contacts.map((contact) => [`${contact.accountId}|${contact.chatId}`, contact])).values()];
  if (unique.length < 1 || input.contacts.length > maxContacts) return err({ code: "INVALID_INPUT", message: "Between 1 and 500 contacts are required" });
  const contacts = await deps.findContacts(unique);
  if (!contacts.success) return contacts;
  const customerIds = [...new Set(contacts.data.flatMap((contact) => contact.customerId ? [contact.customerId] : []))];
  const names = customerIds.length > 0 ? await deps.findCustomerNames(customerIds) : ok(new Map<CustomerId, string | null>());
  if (!names.success) return names;
  return ok(contacts.data.map(({ accountId, chatId, customerId }) => ({
    accountId, chatId, customerName: (customerId ? names.data.get(customerId) : null) || null,
  })));
}
