import type { Result } from "@shared/result";
import { incomingMessageTime } from "@core/src/features/chats/domain/mobile-message";
import type { Chat, NewMobileMessage, RegisterMobileMessageError, StoreOutcome } from "@core/src/features/chats/domain/mobile-message";
import type { ContactReport, WhatsAppContact } from "@core/src/features/contacts";

type StoreError = RegisterMobileMessageError;
export type StoreMobileMessageDependencies = Readonly<{
  ensureContact: (input: Readonly<{ companyId: string; whatsappAccountId: string; whatsappLid: string }>) => Promise<Result<WhatsAppContact, StoreError>>;
  /** Requires the caller's transaction; see `contacts.recordContactDetails`. */
  recordContactDetails: (contactId: string, report: ContactReport) => Promise<Result<Readonly<{ changed: boolean }>, StoreError>>;
  ensureChat: (contactId: string) => Promise<Result<Chat, StoreError>>;
  insertAndRead: (input: NewMobileMessage, chatId: string) => Promise<Result<StoreOutcome, StoreError>>;
  /** Lowers the chat's first incoming time to `at` when it is unset or later; see `chatRepository.recordIncomingTime`. */
  recordIncomingTime: (chatId: string, at: Date) => Promise<Result<null, StoreError>>;
  transaction: <T>(operation: () => Promise<Result<T, StoreError>>) => Promise<Result<T, StoreError>>;
}>;

export function storeMobileMessage(input: NewMobileMessage, dependencies: StoreMobileMessageDependencies): Promise<Result<StoreOutcome, StoreError>> {
  return dependencies.transaction(async () => {
    const contact = await dependencies.ensureContact({ companyId: input.companyId, whatsappAccountId: input.accountId, whatsappLid: input.remoteChatId });
    if (!contact.success) return contact;
    if (input.contact.phone !== undefined || input.contact.username !== undefined) {
      const recorded = await dependencies.recordContactDetails(contact.data.id, input.contact);
      if (!recorded.success) return recorded;
    }
    const chat = await dependencies.ensureChat(contact.data.id);
    if (!chat.success) return chat;
    const stored = await dependencies.insertAndRead(input, chat.data.id);
    if (!stored.success || !stored.data.created || stored.data.message.direction !== "incoming") return stored;
    const recorded = await dependencies.recordIncomingTime(chat.data.id, incomingMessageTime(stored.data.message));
    return recorded.success ? stored : recorded;
  });
}
