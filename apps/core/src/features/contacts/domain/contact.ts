import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { internationalPhonePattern } from "@shared/phone";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
export type { CustomerId } from "@core/src/features/customers/domain/customer";

export type WhatsAppContact = Readonly<{ id: string; whatsappAccountId: string; whatsappLid: string; createdAt: Date; updatedAt: Date }>;

export function validWhatsAppLid(value: string): boolean {
  return value.length <= 128 && /^[0-9]+@lid$/.test(value);
}

export type ContactUsername = string & { readonly __brand: "ContactUsername" };
export type ContactDetails = Readonly<{ phone: PhoneNumber | null; username: ContactUsername | null }>;
/** What the phone reported with one message; an absent field is "not reported", never "remove". */
export type ContactReport = Readonly<{ phone?: PhoneNumber; username?: ContactUsername }>;

/** A contact as the provider way sees it: it may have no LID. */
export type ProviderContact = Readonly<{ id: string }>;

/** 1 to 64 bytes, no whitespace, no leading «@». */
export function parseContactUsername(raw: string): Result<ContactUsername, Readonly<{ code: "INVALID_CONTACT"; message: string }>> {
  const bytes = new TextEncoder().encode(raw).length;
  return bytes >= 1 && bytes <= 64 && !/\s/u.test(raw) && !raw.startsWith("@")
    ? ok(raw as ContactUsername) : err({ code: "INVALID_CONTACT", message: "Invalid contact username" });
}

/** International format: «+», then 8 to 15 digits, the first not zero. */
export function parseContactPhone(raw: string): Result<PhoneNumber, Readonly<{ code: "INVALID_CONTACT"; message: string }>> {
  return internationalPhonePattern.test(raw) ? ok(raw as PhoneNumber) : err({ code: "INVALID_CONTACT", message: "Invalid contact phone" });
}
