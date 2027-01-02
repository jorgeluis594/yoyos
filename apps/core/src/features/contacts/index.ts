import { ensureWhatsAppContact as ensureWhatsAppContactWithRepository, type EnsureWhatsAppContactInput } from "@core/src/features/contacts/application/ensure-whatsapp-contact";
import { whatsappContactRepository } from "@core/src/features/contacts/infrastructure/contact-repository";

export function ensureWhatsAppContact(input: EnsureWhatsAppContactInput) {
  return ensureWhatsAppContactWithRepository(input, whatsappContactRepository);
}
export type { ContactError } from "@core/src/features/contacts/application/ensure-whatsapp-contact";
export type { WhatsAppContact } from "@core/src/features/contacts/domain/contact";
export { ensureCustomerForContact, findChatAddress, lockContact, recordContactDetails } from "@core/src/features/contacts/infrastructure/contact-repository";
export type { ContactDetails, ContactReport, ContactUsername } from "@core/src/features/contacts/domain/contact";
export { parseContactPhone, parseContactUsername } from "@core/src/features/contacts/domain/contact";
import { resolveProviderContact as resolveProviderContactWithRepository, type ResolveProviderContactInput } from "@core/src/features/contacts/application/resolve-provider-contact";
import { providerContactRepository } from "@core/src/features/contacts/infrastructure/contact-repository";

/** The contact of a person of the provider; requires the caller's transaction. */
export const resolveProviderContact = (input: ResolveProviderContactInput) => resolveProviderContactWithRepository(input, providerContactRepository);
export type { ProviderContact } from "@core/src/features/contacts/domain/contact";
export { saveLinkedStoreNumber } from "@core/src/features/contacts/infrastructure/linked-store-number-repository";
export { chatNumberOf, type ChatNumber } from "@core/src/features/contacts/infrastructure/contact-repository";
export { hasLinkedNumber } from "@core/src/features/contacts/infrastructure/linked-store-number-repository";
