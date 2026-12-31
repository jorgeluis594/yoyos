import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { automaticRepliesFeature, findFeatureSwitchedOnAt } from "@core/src/features/business-features/composition";
import { hasMessageBetween } from "@core/src/features/chats/composition";
import { openReplyReading } from "@core/src/features/automatic-replies/application/open-reply-reading";
import "@core/src/features/automatic-replies/application/events";
import { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
import { findSentReplies } from "@core/src/features/automatic-replies/infrastructure/sent-reply-repository";
import { recordTurn } from "@core/src/features/automatic-replies/infrastructure/turn-repository";
import type { ReplyCapabilities } from "@core/src/features/orders/application/reply-capabilities";
import type { CompanyId } from "@core/src/features/orders/domain/order";

/** Each task of the feature adds its own exports here. */
export { notConnectedReplySender } from "@core/src/features/automatic-replies/infrastructure/not-connected-reply-sender";
export { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
export { composeReplyText } from "@core/src/features/automatic-replies/application/write-reply";
export { replyWriterFromEnv } from "@core/src/features/automatic-replies/infrastructure/writer/create-writer";

/** What `orders` is given to read a message with automatic replies and leave its turn. */
export const replyReadingCapabilities: ReplyCapabilities = {
  openReplyReading: (message) => openReplyReading({ ...message, companyId: getCompanyId() as CompanyId }, {
    findSettings: findReplySettings,
    findFeatureSwitchedOnAt: (companyId) => findFeatureSwitchedOnAt(companyId, automaticRepliesFeature),
    findSentReplies,
    hasMessageBetween,
  }),
  recordTurn,
};
