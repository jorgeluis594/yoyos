import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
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

/** 1 to 64 bytes, no whitespace, no leading «@». */
export function parseContactUsername(raw: string): Result<ContactUsername, Readonly<{ code: "INVALID_CONTACT"; message: string }>> {
  const bytes = new TextEncoder().encode(raw).length;
  return bytes >= 1 && bytes <= 64 && !/\s/u.test(raw) && !raw.startsWith("@")
    ? ok(raw as ContactUsername) : err({ code: "INVALID_CONTACT", message: "Invalid contact username" });
}
