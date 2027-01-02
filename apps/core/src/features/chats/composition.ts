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
