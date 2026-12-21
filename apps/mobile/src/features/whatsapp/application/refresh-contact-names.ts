import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { Clock, ContactNameUpdate, MessageStore, Session, StoreError } from "@mobile/features/whatsapp/application/ports";
import { parseAccountId, parseChatId, type WhatsAppAccountId, type WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import type { ContactNamesApi } from "@mobile/features/whatsapp/infrastructure/contact-names-api";

/** Core answers for 500 contacts per call. */
const batchSize = 500;

export type RefreshContactNamesDeps = Readonly<{
  api: Pick<ContactNamesApi, "findContactNames">;
  store: Pick<MessageStore, "saveContactNames">;
  session: () => Session | null;
  now: Clock;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

export type ConversationIdentity = Readonly<{ accountId: WhatsAppAccountId; chatId: WhatsAppChatId }>;

/**
 * Asks core for the customer names of the conversations, in batches, and saves each answer unless the session changed meanwhile.
 * A failed batch saves nothing and stops the refresh: the cached names stay as they were. Core's answer for a contact it
 * does not know is absent, so that contact keeps its cached name.
 */
export function refreshContactNames(deps: RefreshContactNamesDeps) {
  return async (conversations: readonly ConversationIdentity[]): Promise<Result<void, TransportError | StoreError>> => {
    const session = deps.session();
    if (session === null) return ok(undefined);
    for (let at = 0; at < conversations.length; at += batchSize) {
      const batch = conversations.slice(at, at + batchSize);
      const answer = await deps.api.findContactNames(batch);
      if (!answer.success) {
        deps.debug?.("contact_names_refresh_failed", { errorCode: answer.error.code, batchSize: batch.length });
        return err(answer.error);
      }
      const current = deps.session();
      if (current === null || current.generation !== session.generation || current.companyId !== session.companyId) return ok(undefined);
      const asked = new Set(batch.map((item) => `${item.accountId}|${item.chatId}`));
      const names: ContactNameUpdate[] = [];
      for (const entry of answer.data) {
        const accountId = parseAccountId(entry.accountId);
        const chatId = parseChatId(entry.chatId);
        if (!accountId.success || !chatId.success || !asked.has(`${entry.accountId}|${entry.chatId}`)) continue;
        names.push({ accountId: accountId.data, chatId: chatId.data, customerName: entry.customerName });
      }
      const saved = await deps.store.saveContactNames(session.companyId, names, deps.now());
      if (!saved.success) return err(saved.error);
    }
    return ok(undefined);
  };
}
