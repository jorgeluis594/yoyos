import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ReplyNotSentReason, ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";

export type StoredReply = Readonly<{ id: string; messageId: ChatMessageId; text: string; createdAt: Date; status: ReplyStatus }>;

export type ChatReply = Readonly<{
  id: string; messageId: ChatMessageId; text: string;
  /** When it was sent, or else when it was created. */
  at: Date;
  state: "sending" | "sent" | "not_sent" | "in_doubt";
  reason: Exclude<ReplyNotSentReason, "monthly_limit"> | null;
}>;

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type FindChatRepliesError = Failure | Readonly<{ code: "INVALID_INPUT"; message: string }>;

export type FindChatRepliesDependencies = Readonly<{
  /** The company's replies keyed by these messages; unknown ids have none. */
  findReplies: (messageIds: readonly ChatMessageId[]) => Promise<Result<readonly StoredReply[], Failure>>;
}>;

const maxMessages = 100;

/** The apps know the monthly limit only as a refusal. */
const shownReason = (reason: ReplyNotSentReason) => reason === "monthly_limit" ? "refused" : reason;

/** The replies that answer these messages; a cancelled one was never said and is left out. */
export async function findChatReplies(messageIds: readonly ChatMessageId[], deps: FindChatRepliesDependencies): Promise<Result<readonly ChatReply[], FindChatRepliesError>> {
  if (messageIds.length < 1 || messageIds.length > maxMessages) return err({ code: "INVALID_INPUT", message: "Between 1 and 100 message ids are required" });
  const found = await deps.findReplies(messageIds);
  if (!found.success) return found;
  return ok(found.data.flatMap(({ id, messageId, text, createdAt, status }): ChatReply[] => status.kind === "cancelled" ? [] : [{
    id, messageId, text,
    at: status.kind === "sent" ? status.at : createdAt,
    state: status.kind === "saved" ? "sending" : status.kind,
    reason: status.kind === "not_sent" ? shownReason(status.reason) : null,
  }]));
}
