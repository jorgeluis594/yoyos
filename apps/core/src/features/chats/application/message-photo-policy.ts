import type { MessagePhotoDue } from "@core/src/features/chats/application/events";
import type { HandlerPolicy, RetryPolicy } from "@core/src/shared/events/application/contracts";

export const bringMessagePhotoQueueId = "bring-message-photo";
export const messagePhotoDeadLetterId = "bring-message-photo-dead-letter";
export const bringMessageAudioQueueId = "bring-message-audio";
export const messageAudioDeadLetterId = "bring-message-audio-dead-letter";
export const releaseHeldMessagesQueueId = "release-held-messages";

/** About three hours of retries (initial values, adjustable); history never takes the place of new photos of a store. */
export const bringMessagePhotoPolicy = {
  retries: 20, retryDelaySeconds: 5, exponentialBackoff: true, retryDelayMaxSeconds: 900, expireInSeconds: 60, concurrency: 16,
  groupKey: (payload: MessagePhotoDue) => `${payload.companyId}:${payload.history ? "history" : "new"}`, groupConcurrency: 4,
} as const satisfies HandlerPolicy<MessagePhotoDue>;

/** The retries of a photo. Fewer at once, because an audio weighs more. */
export const bringMessageAudioPolicy = { ...bringMessagePhotoPolicy, concurrency: 4, groupConcurrency: 2 } as const satisfies HandlerPolicy<MessagePhotoDue>;

/** Ending a photo must not be lost, or what waits behind it only goes on when its wait ends. */
export const messagePhotoDeadLetterPolicy = { retries: 20, retryDelaySeconds: 5, exponentialBackoff: true, retryDelayMaxSeconds: 900, concurrency: 4 } as const satisfies RetryPolicy;

export const releaseHeldMessagesPolicy = { retries: 8, retryDelaySeconds: 5, exponentialBackoff: true, concurrency: 4 } as const satisfies RetryPolicy;
