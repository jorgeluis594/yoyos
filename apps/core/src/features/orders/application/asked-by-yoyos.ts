import type { Result } from "@shared/result";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

/** Per chat, the pending Yoyos already asked about while the buyer has not written again. The reads only pass it for a client that shows it. */
export type FindAskedByYoyos = (chatIds: readonly ChatId[]) => Promise<Result<ReadonlyMap<ChatId, ChatPendingId>,
  Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;
