import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type MarkChatReadError = Readonly<{ code: "CHAT_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
type Persistence = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type MarkChatReadDependencies = Readonly<{
  /** Locks the chat's row until the transaction ends; false without that chat. */
  lockChat: (chatId: string) => Promise<Result<boolean, Persistence>>;
  /** The latest reception among the buyer's messages of the chat, shown or not; null without one. */
  findLatestReception: (chatId: string) => Promise<Result<Date | null, Persistence>>;
  /** Raises the read mark to `upTo`, never lowering it, and counts what was received after it. */
  saveReadMark: (chatId: string, upTo: Date) => Promise<Result<null, Persistence>>;
  transaction: <T>(operation: () => Promise<Result<T, MarkChatReadError>>) => Promise<Result<T, MarkChatReadError>>;
}>;

/** `upTo` is the reception time core gave with the conversation, so a message that arrives meanwhile stays unread. */
export function markChatRead(input: Readonly<{ chatId: string; upTo: Date }>, deps: MarkChatReadDependencies): Promise<Result<null, MarkChatReadError>> {
  return deps.transaction(async () => {
    const locked = await deps.lockChat(input.chatId);
    if (!locked.success) return locked;
    if (!locked.data) return err({ code: "CHAT_NOT_FOUND", message: "Chat not found" });
    const latest = await deps.findLatestReception(input.chatId);
    if (!latest.success) return latest;
    if (!latest.data) return ok(null);
    // It comes from the browser: a time in the future would hide what has not arrived.
    return deps.saveReadMark(input.chatId, input.upTo < latest.data ? input.upTo : latest.data);
  });
}
