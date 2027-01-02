import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import { lockContact, resolveProviderContact } from "@core/src/features/contacts";
import { registerProviderMessages as register, type RegisterProviderMessages, type RegisterProviderMessagesError } from "@core/src/features/chats/application/register-provider-messages";
import type { ChatMessageId, CompanyId } from "@core/src/features/chats/domain/mobile-message";
import { applicationPublisher } from "@core/src/features/chats/infrastructure/application-publisher";
import { chatRepository } from "@core/src/features/chats/infrastructure/chat-repository";
import { publishPhotoDue } from "@core/src/features/chats/infrastructure/mobile-message-dispatch";
import { reportPairedCopies, storeMessageCopies } from "@core/src/features/chats/infrastructure/message-copy-repository";
import { insertUnshownMessages, markCopiesOfReply, recordChatActivity } from "@core/src/features/chats/infrastructure/chat-activity-repository";
import { findReplyCopies } from "@core/src/features/chats/reply-copies";
import { releaseChatMessages } from "@core/src/features/chats/release-chat-messages";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message" } as const;
const invalid = { code: "INVALID_STORED_DATA", message: "Invalid stored message" } as const;
const failed = (code: string): RegisterProviderMessagesError => code === "PERSISTENCE_UNAVAILABLE" ? unavailable : invalid;

export const registerProviderMessages: RegisterProviderMessages = (input) => register(input, {
  resolveContact: async (storePhone, person) => {
    const result = await resolveProviderContact({ storePhone, ...person });
    return result.success ? result : err(failed(result.error.code));
  },
  ensureChat: async (contactId) => {
    const result = await chatRepository.ensureChat(contactId);
    return result.success ? result : err(failed(result.error.code));
  },
  lockContact: async (contactId) => {
    const result = await lockContact(contactId);
    return result.success ? result : err(failed(result.error.code));
  },
  storeCopies: storeMessageCopies,
  findReplyCopies,
  markCopiesOfReply: async (messageIds) => {
    const marked = await markCopiesOfReply(messageIds);
    return marked.success ? marked : err(unavailable);
  },
  storeUnshown: async (chatId, messages) => {
    const inserted = await insertUnshownMessages(chatId, messages);
    return inserted.success ? inserted : err(unavailable);
  },
  recordChatActivity: async (chatId, activity) => {
    const recorded = await recordChatActivity(chatId, activity);
    return recorded.success ? recorded : err(unavailable);
  },
  recordIncomingTime: async (chatId, at) => {
    const result = await chatRepository.recordIncomingTime(chatId, at);
    return result.success ? result : err(failed(result.error.code));
  },
  transaction: async (operation) => {
    try {
      return await withinTransaction(operation);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_commit_provider_messages", companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE" }, "unable_to_commit_provider_messages");
      return err(unavailable);
    }
  },
  publishPhotoDue: (payload) => publishPhotoDue(applicationPublisher, payload),
  release: releaseChatMessages,
  reportPaired: reportPairedCopies,
  reportStored: (entry) => log.info({ event: "provider_messages_stored", ...entry }, "provider_messages_stored"),
  companyId: () => getCompanyId() as CompanyId,
  newMessageId: () => randomUUID() as ChatMessageId,
  now: () => new Date(),
});
