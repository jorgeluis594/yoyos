import type { Result } from "@shared/result";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ReplyReading } from "@core/src/features/orders/domain/reply-facts";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { EventBusError } from "@core/src/shared/events/application/contracts";

type ReplyPersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type ReplyReadingContext = Readonly<{
  /** The numbered list of the last thing Yoyos sent, while nobody wrote after it; whether its pending still waits is checked by the reading. */
  lastList: Readonly<{ pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }> | null;
  /** Replies already sent; the reading keeps the ones in the window of its context. */
  sentReplies: readonly Readonly<{ at: Date; text: string }>[];
}>;

/** What automatic replies give the reading of a message; `orders` never imports the feature that implements it. */
export type ReplyCapabilities = Readonly<{
  /** Null: feature or setting off, or the message reached core before the setting was switched on. Asked once, when the reading starts. */
  openReplyReading: (message: Readonly<{ chatId: ChatId; receivedAt: Date }>) => Promise<Result<ReplyReadingContext | null, ReplyPersistenceError>>;
  /** Inside the transaction that records the outcome. */
  recordTurn: (turn: Readonly<{ messageId: ChatMessageId; chatId: ChatId; reading: ReplyReading }>) => Promise<Result<null, ReplyPersistenceError>>;
}>;

/** After the commit of a reading that left a turn. */
export type PublishBuyerReplyDue = (payload: Readonly<{ companyId: CompanyId; chatId: ChatId }>) => Promise<Result<void, EventBusError>>;
