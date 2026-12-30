/** Each task of the feature adds its own exports here. */
export { notConnectedReplySender } from "@core/src/features/automatic-replies/infrastructure/not-connected-reply-sender";
export { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";

import { findChatReplies } from "@core/src/features/automatic-replies/application/find-chat-replies";
import { findReplies } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

export { findAskedByYoyos } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
export const automaticReplies = {
  findChatReplies: (messageIds: readonly ChatMessageId[]) => findChatReplies(messageIds, { findReplies }),
};
