import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { activityKind, chatActivity, type ChatActivity } from "@core/src/features/chats/domain/chat-activity";
import { incomingMessageTime } from "@core/src/features/chats/domain/mobile-message";
import type { StoredOutgoing } from "@core/src/features/chats/domain/reply-copy";
import type { Chat, NewMobileMessage, ReceivedMobileMessage, RegisterMobileMessageError, StoreOutcome } from "@core/src/features/chats/domain/mobile-message";
import type { ContactReport, WhatsAppContact } from "@core/src/features/contacts";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";

type StoreError = RegisterMobileMessageError;
export type StoreMobileMessageDependencies = Readonly<{
  ensureContact: (input: Readonly<{ companyId: string; whatsappAccountId: string; whatsappLid: string; phone?: PhoneNumber }>) => Promise<Result<WhatsAppContact, StoreError>>;
  /** Requires the caller's transaction; see `contacts.recordContactDetails`. */
  recordContactDetails: (contactId: string, report: ContactReport) => Promise<Result<Readonly<{ changed: boolean }>, StoreError>>;
  ensureChat: (contactId: string) => Promise<Result<Chat, StoreError>>;
  /** Serializes the messages of one contact, so two copies of a message are compared one after the other. */
  lockContact: (contactId: string) => Promise<Result<null, StoreError>>;
  storeCopy: (input: ReceivedMobileMessage, chatId: string) => Promise<Result<StoreOutcome, StoreError>>;
  /** Lowers the chat's first incoming time to `at` when it is unset or later; see `chatRepository.recordIncomingTime`. */
  recordIncomingTime: (chatId: string, at: Date) => Promise<Result<null, StoreError>>;
  /** The ids of these outgoing messages that are copies of a message Yoyos wrote. */
  findReplyCopies: (chatId: string, rows: readonly StoredOutgoing[]) => Promise<Result<readonly string[], Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;
  markCopiesOfReply: (messageIds: readonly string[]) => Promise<Result<null, StoreError>>;
  recordChatActivity: (chatId: string, activity: ChatActivity) => Promise<Result<null, StoreError>>;
  now: () => Date;
  transaction: <T>(operation: () => Promise<Result<T, StoreError>>) => Promise<Result<T, StoreError>>;
}>;

export function storeMobileMessage(input: NewMobileMessage, dependencies: StoreMobileMessageDependencies): Promise<Result<StoreOutcome, StoreError>> {
  return dependencies.transaction(async () => {
    const contact = await dependencies.ensureContact({ companyId: input.companyId, whatsappAccountId: input.accountId, whatsappLid: input.remoteChatId,
      ...(input.contact.phone === undefined ? {} : { phone: input.contact.phone }) });
    if (!contact.success) return contact;
    if (input.contact.phone !== undefined || input.contact.username !== undefined) {
      const recorded = await dependencies.recordContactDetails(contact.data.id, input.contact);
      if (!recorded.success) return recorded;
    }
    const chat = await dependencies.ensureChat(contact.data.id);
    if (!chat.success) return chat;
    const locked = await dependencies.lockContact(contact.data.id);
    if (!locked.success) return locked;
    // Taken under the lock, so the order of reception is the order of storage within a chat.
    const stored = await dependencies.storeCopy({ ...input, receivedAt: dependencies.now() }, chat.data.id);
    if (!stored.success) return stored;
    const { message, created, becameNew } = stored.data;
    const createdAsNew = created || becameNew;
    if (createdAsNew && message.direction === "outgoing" && !message.fromHistory) {
      const text = input.content.type === "text" ? input.content.text : input.content.caption;
      const copies = await dependencies.findReplyCopies(chat.data.id, [{ id: message.id, whatsappMessageId: input.whatsappMessageId, text, receivedAt: message.receivedAt }]);
      if (!copies.success) return copies;
      if (copies.data.length) {
        const marked = await dependencies.markCopiesOfReply(copies.data);
        return marked.success ? stored : marked;
      }
    }
    const activity = chatActivity([{ kind: activityKind(message, createdAsNew), sentAt: message.sentAt, receivedAt: message.receivedAt }]);
    const moved = activity ? await dependencies.recordChatActivity(chat.data.id, activity) : ok(null);
    if (!moved.success) return moved;
    if (!created || message.direction !== "incoming") return stored;
    const recorded = await dependencies.recordIncomingTime(chat.data.id, incomingMessageTime(message));
    return recorded.success ? stored : recorded;
  });
}
