import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import { validWhatsAppLid, type WhatsAppContact } from "@core/src/features/contacts/domain/contact";

export type ContactError = Readonly<{ code: "INVALID_CONTACT" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type EnsureWhatsAppContactInput = Readonly<{
  companyId: string; whatsappAccountId: string; whatsappLid: string;
  /** The number the phone reported for the other party; with it, a person only the provider knows is recognized. */
  phone?: PhoneNumber;
}>;
export type WhatsAppContactRepository = Readonly<{
  insertIfAbsent: (input: EnsureWhatsAppContactInput) => Promise<Result<WhatsAppContact, ContactError>>;
}>;

export function ensureWhatsAppContact(input: EnsureWhatsAppContactInput, repository: WhatsAppContactRepository): Promise<Result<WhatsAppContact, ContactError>> {
  if (!validWhatsAppLid(input.whatsappAccountId) || !validWhatsAppLid(input.whatsappLid)) {
    return Promise.resolve(err({ code: "INVALID_CONTACT", message: "Invalid contact" }));
  }
  return repository.insertIfAbsent(input);
}
