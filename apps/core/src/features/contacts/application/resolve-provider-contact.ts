import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ContactError } from "@core/src/features/contacts/application/ensure-whatsapp-contact";
import type { ContactReport, ContactUsername, ProviderContact } from "@core/src/features/contacts/domain/contact";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";

export type ResolveProviderContactInput = Readonly<{
  /** The store number the person wrote to. */
  storePhone: PhoneNumber;
  externalUserId: string;
  phone: PhoneNumber | null;
  username: ContactUsername | null;
}>;

export type ProviderContactRepository = Readonly<{
  findByExternalIdentity: (storePhone: PhoneNumber, externalUserId: string) => Promise<Result<ProviderContact | null, ContactError>>;
  lockStorePhone: (storePhone: PhoneNumber, phone: PhoneNumber) => Promise<Result<void, ContactError>>;
  /** At most two: enough to know whether the contact is the only one. */
  findStoreContacts: (storePhone: PhoneNumber, phone: PhoneNumber) => Promise<Result<readonly Readonly<{ id: string; hasLid: boolean; hasExternalIdentity: boolean }>[], ContactError>>;
  setExternalIdentity: (contactId: string, storePhone: PhoneNumber, externalUserId: string) => Promise<Result<null, ContactError>>;
  insertExternalIfAbsent: (input: ResolveProviderContactInput) => Promise<Result<ProviderContact, ContactError>>;
  recordContactDetails: (contactId: string, report: ContactReport) => Promise<Result<unknown, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>>;
}>;

/** Requires the caller's transaction. Finds, joins or creates the contact of a person of the provider; two contacts that exist are never merged. */
export async function resolveProviderContact(input: ResolveProviderContactInput, repository: ProviderContactRepository): Promise<Result<ProviderContact, ContactError>> {
  const report: ContactReport = { ...(input.phone === null ? {} : { phone: input.phone }), ...(input.username === null ? {} : { username: input.username }) };
  const known = async (contact: ProviderContact): Promise<Result<ProviderContact, ContactError>> => {
    const recorded = await repository.recordContactDetails(contact.id, report);
    return recorded.success ? ok(contact) : err(recorded.error);
  };
  const found = await repository.findByExternalIdentity(input.storePhone, input.externalUserId);
  if (!found.success) return found;
  if (found.data) return known(found.data);
  if (input.phone === null) return repository.insertExternalIfAbsent(input);
  const locked = await repository.lockStorePhone(input.storePhone, input.phone);
  if (!locked.success) return locked;
  const again = await repository.findByExternalIdentity(input.storePhone, input.externalUserId);
  if (!again.success) return again;
  if (again.data) return known(again.data);
  const matches = await repository.findStoreContacts(input.storePhone, input.phone);
  if (!matches.success) return matches;
  const [only, second] = matches.data;
  if (!only || second || !only.hasLid || only.hasExternalIdentity) return repository.insertExternalIfAbsent(input);
  const joined = await repository.setExternalIdentity(only.id, input.storePhone, input.externalUserId);
  return joined.success ? known({ id: only.id }) : joined;
}
