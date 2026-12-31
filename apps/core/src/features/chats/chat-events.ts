import { err, ok } from "@shared/functional";
import { bringMessagePhoto, giveUpMessagePhoto, type BringMessagePhotoDependencies, type BringPhotoError } from "@core/src/features/chats/application/bring-message-photo";
import type { MessagePhotoDue } from "@core/src/features/chats/application/events";
import type { FetchPhoto } from "@core/src/features/chats/application/fetch-photo";
import { bringMessagePhotoPolicy } from "@core/src/features/chats/application/message-photo-policy";
import { giveUpPhoto, isPhotoPending, settlePhoto } from "@core/src/features/chats/infrastructure/message-photo-repository";
import { createReleaseChatMessages } from "@core/src/features/chats/chat-release";
import type { ChatEventPublisher } from "@core/src/features/chats/infrastructure/mobile-message-dispatch";
import type { EventHandler, EventHandlerContext } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { deleteCompanyImage, storeCompanyImage } from "@core/src/shared/images";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const photoFields = (payload: MessagePhotoDue, context: EventHandlerContext, started: number, errorCode?: string) => ({
  companyId: payload.companyId, messageId: payload.messageId, history: payload.history, attempt: context.attempt, errorCode, durationMs: Math.round(performance.now() - started) });

const retryable = (error: BringPhotoError) => err({ code: error.code, message: error.message, retryable: true });

function photoDependencies(fetchPhoto: FetchPhoto, release: BringMessagePhotoDependencies["release"], context: EventHandlerContext, started: number): BringMessagePhotoDependencies {
  return {
    isPending: isPhotoPending, fetchPhoto, storeImage: storeCompanyImage, deleteImage: deleteCompanyImage, settlePhoto, giveUpPhoto, release,
    reportStored: (payload, settled) => {
      log.info({ event: "message_photo_stored", ...photoFields(payload, context, started) }, "message_photo_stored");
      if (settled.kind === "paired") log.info({ event: "message_copy_paired", companyId: payload.companyId, messageId: settled.messageId, by: "photo", deltaMs: settled.deltaMs }, "message_copy_paired");
    },
    reportFailed: (payload, errorCode) => log.error({ event: "message_photo_failed", ...photoFields(payload, context, started, errorCode) }, "message_photo_failed"),
  };
}

/**
 * Handlers of `message_photo_due`; `fetchPhoto` is the provider's and `publisher` the event bus, both joined at composition. This file must not reach
 * `composition/event-bus.ts`: `composition/event-handlers.ts` imports it.
 */
export function createMessagePhotoHandlers(fetchPhoto: FetchPhoto, publisher: ChatEventPublisher): Readonly<{
  handler: EventHandler<AppEvents, "message_photo_due">; deadLetterHandler: EventHandler<AppEvents, "message_photo_due">;
}> {
  const release = createReleaseChatMessages(publisher);
  return {
    handler: (payload, _metadata, context) => withTenantIsolation(payload.companyId, async () => {
      const started = performance.now();
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(bringMessagePhotoPolicy.expireInSeconds * 1000)]);
      const result = await bringMessagePhoto(payload, signal, photoDependencies(fetchPhoto, release, context, started));
      if (result.success) return ok(undefined);
      log.warn({ event: "message_photo_retry", ...photoFields(payload, context, started, result.error.code) }, "message_photo_retry");
      return retryable(result.error);
    }),
    deadLetterHandler: (payload, _metadata, context) => withTenantIsolation(payload.companyId, async () => {
      const result = await giveUpMessagePhoto(payload, "RETRIES_EXHAUSTED", photoDependencies(fetchPhoto, release, context, performance.now()));
      return result.success ? ok(undefined) : retryable(result.error);
    }),
  };
}

/** Handler of `held_messages_due`: the wait for a photo ended. */
export function createReleaseHeldMessagesHandler(publisher: ChatEventPublisher): EventHandler<AppEvents, "held_messages_due"> {
  const release = createReleaseChatMessages(publisher);
  return (payload) => withTenantIsolation(payload.companyId, async () => {
    const released = await release({ chatId: payload.chatId });
    if (!released.success) return err({ code: released.error.code, message: released.error.message, retryable: true });
    log.info({ event: "held_messages_released", companyId: payload.companyId, chatId: payload.chatId, count: released.data.released }, "held_messages_released");
    return ok(undefined);
  });
}
