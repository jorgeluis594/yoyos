import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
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
