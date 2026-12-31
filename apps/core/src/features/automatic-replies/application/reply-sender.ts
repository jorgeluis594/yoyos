import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

export type BuyerReplyId = string & { readonly __brand: "BuyerReplyId" };

export type SendOutcome =
  | Readonly<{ kind: "sent"; externalMessageId: string }>
  | Readonly<{ kind: "not_sent"; reason: "refused" | "disconnected" | "other"; retryable: boolean }>
  | Readonly<{ kind: "in_doubt" }>;

/** The single exit of a reply towards the buyer. */
export type ReplySender = Readonly<{
  connectionState: (companyId: CompanyId) => Promise<Result<"connected" | "not_connected", Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;
  send: (reply: Readonly<{ companyId: CompanyId; replyId: BuyerReplyId; chatId: ChatId; message: OutgoingMessage }>, signal: AbortSignal) => Promise<SendOutcome>;
}>;
