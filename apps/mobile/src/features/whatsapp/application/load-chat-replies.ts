import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import type { TransportError } from "@mobile/shared/application/transport-error";

/** Core answers for 100 messages per call. */
const batchSize = 100;

export type LoadChatRepliesDeps = Readonly<{
  api: Readonly<{ read: (messageIds: readonly string[]) => Promise<Result<readonly ChatReply[], TransportError>> }>;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

/** The replies to these core message ids, asked in groups of 100. A group that fails fails the read, so what is shown is kept. */
export function loadChatReplies(deps: LoadChatRepliesDeps) {
  return async (coreMessageIds: readonly string[]): Promise<Result<readonly ChatReply[], TransportError>> => {
    const replies: ChatReply[] = [];
    for (let at = 0; at < coreMessageIds.length; at += batchSize) {
      const batch = await deps.api.read(coreMessageIds.slice(at, at + batchSize));
      if (!batch.success) {
        deps.debug?.("chat_replies_refresh_failed", { errorCode: batch.error.code });
        return err(batch.error);
      }
      replies.push(...batch.data);
    }
    return ok(replies);
  };
}
