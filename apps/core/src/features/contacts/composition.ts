import { findContactNames as findContactNamesWith, type FindContactNamesInput } from "@core/src/features/contacts/application/find-contact-names";
import { findCustomerNames } from "@core/src/features/customers/composition";
import { findContacts, moveContactToCustomer as moveWithRepository } from "@core/src/features/contacts/infrastructure/contact-repository";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";

/**
 * Moves a WhatsApp contact from one customer to another, so its later chat orders go to the new one. The caller holds the contact lock
 * inside its own transaction; it is a conditional update, so a contact already moved elsewhere stays where it is (`moved: false`).
 */
export function moveContactToCustomer(input: Readonly<{ contactId: string; from: CustomerId; to: CustomerId }>) {
  return moveWithRepository(input);
}

/** The customer name of each known WhatsApp contact (account and chat LID); reads under the request's tenant context. */
export function findContactNames(input: FindContactNamesInput) {
  return findContactNamesWith(input, { findContacts, findCustomerNames });
}
