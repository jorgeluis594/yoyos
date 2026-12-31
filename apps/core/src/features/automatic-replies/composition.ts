import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { automaticRepliesFeature, findFeatureSwitchedOnAt } from "@core/src/features/business-features/composition";
import { hasMessageBetween } from "@core/src/features/chats/composition";
import { openReplyReading } from "@core/src/features/automatic-replies/application/open-reply-reading";
import "@core/src/features/automatic-replies/application/events";
import { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
import { findSentReplies } from "@core/src/features/automatic-replies/infrastructure/sent-reply-repository";
import { recordTurn } from "@core/src/features/automatic-replies/infrastructure/turn-repository";
import type { PublishBuyerReplyDue, ReplyCapabilities } from "@core/src/features/orders/application/reply-capabilities";
import type { CompanyId } from "@core/src/features/orders/domain/order";

/** Each task of the feature adds its own exports here. */
export { notConnectedReplySender } from "@core/src/features/automatic-replies/infrastructure/not-connected-reply-sender";
export { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";

/** After the commit of the reading; the minute job recovers a lost event. */
const publishReplyDue: PublishBuyerReplyDue = async (payload) => {
  try {
    return await applicationEventBus().provider.publish("buyer_reply_due", payload, { eventId: randomUUID(), occurredAt: new Date().toISOString() });
  } catch (cause) {
    log.error({ event: "buyer_reply_due_publish_failed", companyId: payload.companyId, chatId: payload.chatId, err: cause }, "buyer_reply_due_publish_failed");
    return err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "Event publication failed" });
  }
};

/** What `orders` is given to read a message with automatic replies and leave its turn. */
export const replyReadingCapabilities: ReplyCapabilities & Readonly<{ publishReplyDue: PublishBuyerReplyDue }> = {
  openReplyReading: (message) => openReplyReading({ ...message, companyId: getCompanyId() as CompanyId }, {
    findSettings: findReplySettings,
    findFeatureSwitchedOnAt: (companyId) => findFeatureSwitchedOnAt(companyId, automaticRepliesFeature),
    findSentReplies,
    hasMessageBetween,
  }),
  recordTurn,
  publishReplyDue,
};
