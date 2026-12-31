import type { HandlerPolicy, RetryPolicy } from "@core/src/shared/events/application/contracts";
import type { BuyerReplyDue } from "@core/src/features/automatic-replies/application/events";

/** Leaf module: event-handlers reads the policy while loading, before the handler composition exists. */
export const advanceChatRepliesQueueId = "advance-chat-replies";
export const giveUpOnChatQueueId = "give-up-on-chat-replies";

/** Initial values, adjustable. */
export const replySendDeadlineMs = 15_000;
/** How far ahead a due chat is pushed while its job runs, so the minute job does not republish it at once. */
export const replyRedeliveryMs = 2 * 60_000;
export const dueChatsPerCompany = 50;

const sevenDaysInSeconds = 7 * 24 * 3600;

/**
 * One job at a time per chat: the writing and the sending of a chat never overlap. A job that ends failed goes to the dead letter, which
 * gives the chat up and releases it. The 60 s cover the writer (10 s) and the sender (15 s).
 */
export const advanceChatRepliesPolicy: HandlerPolicy<BuyerReplyDue> = {
  concurrency: 8,
  groupKey: (payload) => payload.companyId,
  groupConcurrency: 4,
  orderingKey: (payload) => payload.chatId,
  retries: 4,
  retryDelaySeconds: 5,
  exponentialBackoff: true,
  expireInSeconds: 60,
  deleteAfterSeconds: sevenDaysInSeconds,
};

export const giveUpOnChatPolicy: RetryPolicy = {
  retries: 8,
  retryDelaySeconds: 30,
  exponentialBackoff: false,
  concurrency: 2,
  deleteAfterSeconds: sevenDaysInSeconds,
};
