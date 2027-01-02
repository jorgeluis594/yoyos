import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessageAudioDue } from "@core/src/features/chats/application/events";
import type { FetchPhoto } from "@core/src/features/chats/application/fetch-photo";
import { bringMessageAudioPolicy } from "@core/src/features/chats/application/message-photo-policy";
import { isAudioPending, recordAudio } from "@core/src/features/chats/infrastructure/message-audio-repository";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { EventHandler, EventHandlerContext } from "@core/src/shared/events/application/contracts";
import { deleteImageFile, storeFile } from "@core/src/shared/images";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

type Brought = "stored" | "not_pending";

/** Failures that asking again cannot fix. */
const permanent = new Set(["PHOTO_GONE", "CONNECTION_ENDED", "IMAGE_TOO_LARGE"]);

const audioFields = (payload: MessageAudioDue, context: EventHandlerContext, errorCode?: string) =>
  ({ companyId: payload.companyId, messageId: payload.messageId, history: payload.history, attempt: context.attempt, errorCode });

/** Brings the file of an audio and gives it to its message. */
async function bringAudio(payload: MessageAudioDue, signal: AbortSignal, fetchAudio: FetchPhoto): Promise<Result<Brought, Readonly<{ code: string; message: string }>>> {
  const pending = await isAudioPending(payload.messageId);
  if (!pending.success) return pending;
  if (!pending.data) return ok("not_pending");
  const file = await fetchAudio(payload.mediaId, signal);
  if (!file.success) return file;
  const stored = await storeFile(file.data);
  if (!stored.success) return err({ code: stored.error.code ?? "IMAGE_STORAGE_UNAVAILABLE", message: stored.error.message });
  const recorded = await recordAudio(payload.messageId, stored.data.key);
  // The write may have been made without its answer arriving, so the file stays.
  if (!recorded.success) return recorded;
  if (recorded.data) return ok("stored");
  // Another attempt stored it first, or the message was deleted with its business.
  await deleteImageFile(stored.data.key);
  return ok("not_pending");
}

/** Handlers of `message_audio_due`. The message stays whatever happens to its file, and no order reads it. */
export function createMessageAudioHandlers(fetchAudio: FetchPhoto): Readonly<{
  handler: EventHandler<AppEvents, "message_audio_due">; deadLetterHandler: EventHandler<AppEvents, "message_audio_due">;
}> {
  return {
    handler: (payload, _metadata, context) => withTenantIsolation(payload.companyId, async () => {
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(bringMessageAudioPolicy.expireInSeconds * 1000)]);
      const brought = await bringAudio(payload, signal, fetchAudio);
      if (brought.success) {
        if (brought.data === "stored") log.info({ event: "message_audio_stored", ...audioFields(payload, context) }, "message_audio_stored");
        return ok(undefined);
      }
      const { code, message } = brought.error;
      if (permanent.has(code)) {
        log.error({ event: "message_audio_failed", ...audioFields(payload, context, code) }, "message_audio_failed");
        return ok(undefined);
      }
      log.warn({ event: "message_audio_retry", ...audioFields(payload, context, code) }, "message_audio_retry");
      return err({ code, message, retryable: true });
    }),
    deadLetterHandler: async (payload, _metadata, context) => {
      log.error({ event: "message_audio_failed", ...audioFields(payload, context, "RETRIES_EXHAUSTED") }, "message_audio_failed");
      return ok(undefined);
    },
  };
}
