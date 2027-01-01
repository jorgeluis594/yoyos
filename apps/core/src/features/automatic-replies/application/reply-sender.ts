import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { AfterLimit, OutgoingMessage, SendOutcome } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

export type BuyerReplyId = string & { readonly __brand: "BuyerReplyId" };

export type { SendOutcome };

/** The single exit of a reply towards the buyer. */
export type ReplySender = Readonly<{
  connectionState: (companyId: CompanyId) => Promise<Result<"connected" | "not_connected", Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;
  /** `startedAt` is the committed start of the send. Without `afterLimit`, a number stopped by the monthly limit sends nothing. */
  send: (reply: Readonly<{ companyId: CompanyId; replyId: BuyerReplyId; chatId: ChatId; message: OutgoingMessage; startedAt: Date; afterLimit?: AfterLimit }>,
    signal: AbortSignal) => Promise<SendOutcome>;
}>;
