import { err } from "@shared/functional";
import { markChatRead as markChatReadWith, type MarkChatReadError } from "@core/src/features/chats/application/mark-chat-read";
import { findLatestReception, lockChat, saveReadMark } from "@core/src/features/chats/infrastructure/chat-activity-repository";
import { withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { chatRepository, type RecentChatMessage, type RecentChatMessagesQuery } from "@core/src/features/chats/infrastructure/chat-repository";

export type { RecentChatMessage, RecentChatMessagesQuery };
export { incomingMessageTime } from "@core/src/features/chats/domain/mobile-message";
export { findOrderSourceMessage, type OrderSourceMessage } from "@core/src/features/chats/infrastructure/order-source-message-repository";

/** Whether the seller wrote to the buyer in that span; see `chatRepository.hasOutgoingMessageBetween`. */
export const hasOutgoingMessageBetween = (chatId: string, after: Date, until: Date) => chatRepository.hasOutgoingMessageBetween(chatId, after, until);
/** Whether anybody wrote in the chat in that span; see `chatRepository.hasMessageBetween`. */
export const hasMessageBetween = (chatId: string, after: Date, before: Date, exceptExternalId: string | null) => chatRepository.hasMessageBetween(chatId, after, before, exceptExternalId);
/** When the seller last wrote, leaving out the replies Yoyos sent; see `chatRepository.findLastMessageTime`. */
export const findLastSellerMessageTime = async (chatId: string, excludedExternalIds: readonly string[]) => {
  const found = await chatRepository.findLastMessageTime(chatId, "outgoing", excludedExternalIds);
  return found.success ? { success: true as const, data: found.data?.at ?? null } : found;
};
/** The buyer's last message, with the send time WhatsApp gave it, if any. */
export const findLastBuyerMessage = (chatId: string) => chatRepository.findLastMessageTime(chatId, "incoming", []);
export const findOutgoingMessagesSince = (chatId: string, since: Date) => chatRepository.findOutgoingMessagesSince(chatId, since);
export const findLastIncomingMessageId = (chatId: string) => chatRepository.findLastIncomingMessageId(chatId);
/** The buyer's message that a message of the provider points to; see `chatRepository.findBuyerMessageAtOrBefore`. */
export const findBuyerMessageAtOrBefore = (messageId: string) => chatRepository.findBuyerMessageAtOrBefore(messageId);
/** The messages of a chat just before a message, for the reader's context; see `chatRepository.findRecentChatMessages`. */
export const findRecentChatMessages = (query: RecentChatMessagesQuery) => chatRepository.findRecentChatMessages(query);

/** When the company's first WhatsApp message reached Yoyos, null when none ever did. Runs inside the caller's tenant scope and snapshot. */
export const firstMessageReceivedAt = () => chatRepository.firstMessageReceivedAt();

/** Per bucket [bounds[i], bounds[i+1]), the chats whose first incoming message falls in it; length `bounds.length − 1`. Runs inside the caller's tenant scope and snapshot. */
export const countNewChatsPerBucket = (bounds: readonly Date[]) => chatRepository.countNewChatsPerBucket(bounds);

export { findLatestReception, recordChatActivity } from "@core/src/features/chats/infrastructure/chat-activity-repository";

const unread: MarkChatReadError = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to mark the chat as read" };

/** In the company's context. */
export const markChatRead = (chatId: string, upTo: Date) => markChatReadWith({ chatId, upTo }, {
  lockChat, findLatestReception, saveReadMark,
  transaction: async (operation) => {
    try {
      return await withinTransaction(operation);
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      return err(unread);
    }
  },
});
