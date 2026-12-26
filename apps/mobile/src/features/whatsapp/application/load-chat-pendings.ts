import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { ChatPendingsApi } from "@mobile/features/whatsapp/application/ports";
import type { ChatPendings, PendingResolution } from "@mobile/features/whatsapp/domain/chat-pendings";

/** Core answers for 100 messages per call. */
const batchSize = 100;

export type LoadChatPendingsDeps = Readonly<{
  api: Pick<ChatPendingsApi, "read">;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

/** The resolutions of each older batch, to read it again only when its messages change. */
export type OlderBatches = ReadonlyMap<string, readonly PendingResolution[]>;
export type LoadedChatPendings = Readonly<{ pendings: ChatPendings; older: OlderBatches }>;

/**
 * The pendings of a chat from its core message ids, newest first. The newest batch gives the pendings and the current one;
 * every batch gives resolutions. Older batches are cut from the oldest message, so a new message does not change them.
 */
export function loadChatPendings(deps: LoadChatPendingsDeps) {
  return async (coreMessageIds: readonly string[], known: OlderBatches = new Map()): Promise<Result<LoadedChatPendings, TransportError>> => {
    const newest = await deps.api.read(coreMessageIds.slice(0, batchSize));
    if (!newest.success) {
      deps.debug?.("chat_pendings_refresh_failed", { errorCode: newest.error.code });
      return err(newest.error);
    }
    const older = new Map<string, readonly PendingResolution[]>();
    const oldestFirst = [...coreMessageIds].reverse();
    // An older block can overlap the newest batch: for those messages only what was just read counts.
    const newestIds = new Set(coreMessageIds.slice(0, batchSize));
    for (let at = 0; at < coreMessageIds.length - batchSize; at += batchSize) {
      const batch = oldestFirst.slice(at, at + batchSize);
      const key = batch.join(",");
      let found = known.get(key);
      if (found === undefined) {
        const answer = await deps.api.read(batch);
        // A batch that failed is not remembered, so the next refresh asks for it again.
        if (!answer.success) { deps.debug?.("chat_pendings_refresh_failed", { errorCode: answer.error.code }); continue; }
        found = answer.data.resolutions;
      }
      // For the messages it shares with the newest batch, the block remembers what was just read, so a choice undone meanwhile does not come back once they leave it.
      const inBatch = new Set(batch);
      older.set(key, [...found.filter((resolution) => !newestIds.has(resolution.messageId)), ...newest.data.resolutions.filter((resolution) => inBatch.has(resolution.messageId))]);
    }
    const resolutions = new Map([...[...older.values()].flat().filter((resolution) => !newestIds.has(resolution.messageId)), ...newest.data.resolutions].map((resolution) => [resolution.id, resolution]));
    return ok({ pendings: { pendings: newest.data.pendings, current: newest.data.current, resolutions: [...resolutions.values()] }, older });
  };
}
