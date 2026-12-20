import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { internationalPhonePattern } from "@shared/phone";
import {
  parseAccountId, parseChatId, parsePhoneId,
  type PhoneId, type WhatsAppAccountId, type WhatsAppChatId,
} from "@mobile/features/whatsapp/domain/ids";

/** A verified phone-to-LID correspondence of one account; the table TypeScript resolves unresolved messages with. */
export type IdentityMapping = Readonly<{ accountId: WhatsAppAccountId; phoneId: PhoneId; chatId: WhatsAppChatId }>;

export type IdentityMappingError = Readonly<{ code: "INVALID_ID"; message: string }>;

/** One mapping entry of the native inbox; a single invalid pair makes the whole entry invalid. */
export function fromIdentityMappings(
  accountId: string, pairs: readonly Readonly<{ phoneId: string; lid: string }>[],
): Result<readonly IdentityMapping[], IdentityMappingError> {
  const account = parseAccountId(accountId);
  if (!account.success) return err({ code: "INVALID_ID", message: account.error.message });
  const mappings: IdentityMapping[] = [];
  for (const pair of pairs) {
    const phoneId = parsePhoneId(pair.phoneId);
    if (!phoneId.success) return err({ code: "INVALID_ID", message: phoneId.error.message });
    const chatId = parseChatId(pair.lid, "lid");
    if (!chatId.success) return err({ code: "INVALID_ID", message: chatId.error.message });
    mappings.push({ accountId: account.data, phoneId: phoneId.data, chatId: chatId.data });
  }
  return ok(mappings);
}

/** The username WhatsApp's history reported for one chat of one account. */
export type ContactProfile = Readonly<{ accountId: WhatsAppAccountId; chatId: WhatsAppChatId; username: string }>;

/** One contact profile entry of the native inbox; a single invalid profile makes the whole entry invalid. */
export function fromContactProfiles(
  accountId: string, profiles: readonly Readonly<{ chatId: string; username: string }>[],
): Result<readonly ContactProfile[], IdentityMappingError> {
  const account = parseAccountId(accountId);
  if (!account.success) return err({ code: "INVALID_ID", message: account.error.message });
  const out: ContactProfile[] = [];
  for (const profile of profiles) {
    const chatId = parseChatId(profile.chatId, "lid");
    if (!chatId.success) return err({ code: "INVALID_ID", message: chatId.error.message });
    out.push({ accountId: account.data, chatId: chatId.data, username: profile.username });
  }
  return ok(out);
}

/** What the phone knows about the other party of a chat; absent fields are null. */
export type ContactData = Readonly<{ phone: string | null; username: string | null }>;

/** «+digits» of a phone ID («51987654321@s.whatsapp.net»), or null when it is not an international number. */
export function phoneOfPhoneId(phoneId: string): string | null {
  const match = /^([0-9]+)@s\.whatsapp\.net$/.exec(phoneId);
  if (!match) return null;
  const phone = `+${match[1]}`;
  return internationalPhonePattern.test(phone) ? phone : null;
}
