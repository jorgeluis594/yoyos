import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

type AudioError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

async function guarded<T>(event: string, messageId: string, operation: () => Promise<T>): Promise<Result<T, AudioError>> {
  try {
    return ok(await operation());
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId: getCompanyId(), messageId, errorCode: "PERSISTENCE_UNAVAILABLE" }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message audio" });
  }
}

const pendingAudio = (messageId: string) => ({ companyId: getCompanyId(), id: messageId, type: "audio", audioKey: null }) as const;

export const isAudioPending = (messageId: string) => guarded("unable_to_read_message_audio", messageId, async () =>
  await prisma.chatMessage.count({ where: pendingAudio(messageId) }) === 1);

/** False when the message already has its file, or is gone. */
export const recordAudio = (messageId: string, audioKey: string) => guarded("unable_to_record_message_audio", messageId, async () =>
  (await prisma.chatMessage.updateMany({ where: pendingAudio(messageId), data: { audioKey } })).count === 1);
