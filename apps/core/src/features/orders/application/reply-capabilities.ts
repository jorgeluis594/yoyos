import type { Result } from "@shared/result";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { HandoverInput } from "@core/src/features/orders/domain/reader/readings";
import type { TakingPurchase } from "@core/src/features/orders/domain/taking-purchase";
import type { ChatMessageOutcomes, ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ReplyReading } from "@core/src/features/orders/domain/reply-facts";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { ReadTakenData } from "@core/src/features/orders/domain/taken-words";
import type { HandoverRefusal, TakingDatum } from "@core/src/features/orders/domain/team-notice";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { EventBusError } from "@core/src/shared/events/application/contracts";

type ReplyPersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** The delivery a row of a list meant. */
export type ChosenDelivery = Readonly<{ optionId: DeliveryOptionId; agencyId: DeliveryAgencyId | null; replyId: string }>;

/** The order Yoyos is taking in the chat, in progress or returned to the seller. */
export type TakingContext = Readonly<{
  id: string;
  /** Null while it has no order. */
  orderId: OrderId | null;
  /** When the chat was first handed over for it: what the buyer wrote after that may carry data of the order, however often it is handed over again. */
  startedAt: Date;
  /** The data its last sent message asked for. */
  asked: readonly TakingDatum[];
  /** What the message picked in a list of Yoyos; null when it picked nothing or the row is not one of this chat. */
  chosen: ChosenDelivery | null;
}>;

export type ReplyReadingContext = Readonly<{
  /** The numbered list of the last thing Yoyos sent, while nobody wrote after it; whether its pending still waits is checked by the reading. */
  lastList: Readonly<{ pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }> | null;
  /** Replies already sent; the reading keeps the ones in the window of its context. */
  sentReplies: readonly Readonly<{ at: Date; text: string }>[];
  taking: TakingContext | null;
}>;

/** The message the seller wrote, as the handover reads it. */
export type SellerMessage = Readonly<{
  messageId: ChatMessageId; companyId: CompanyId; chatId: ChatId; contactId: ContactId;
  externalId: string | null; text: string | null; sentAt: Date; receivedAt: Date; fromHistory: boolean;
  /** The caller records what the result says, with what else it read of the message. */
  outcomeRecordedByCaller?: true;
}>;

/** `ignored`: the message changes nothing for the order takings. */
export type SellerMessageResult =
  | Readonly<{ kind: "ignored" | "returned" | "handed_over" }>
  | Readonly<{ kind: "not_handed_over"; reason: HandoverRefusal }>;

export type SellerMessageError = Readonly<{ code: "AI_PROVIDER_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type HandoverAnswer = Readonly<{ handsOver: "yes" | "no" | "unsure"; /** The words the buyer wrote, checked; null when they could not be read. */ data: ReadTakenData | null; language: BuyerLanguage | null }>;

type SellerDone<T = null> = Promise<Result<T, SellerMessageError>>;

/** What `orders` gives the reading of a seller's message. Every call runs in the context of the company. */
export type SellerOrderPorts = Readonly<{
  /** `windowStart`: how far back another order of the chat still matters. */
  readPurchase: (chatId: ChatId, windowStart: Date) => SellerDone<TakingPurchase>;
  /** The AI call; its values are checked against the buyer's words and its trace is saved. */
  readHandover: (message: SellerMessage, input: HandoverInput, contextMessageIds: readonly ChatMessageId[], signal: AbortSignal) => SellerDone<HandoverAnswer>;
  startConditions: (companyId: CompanyId) => SellerDone<Readonly<{ hasPaymentMethod: boolean; hasDeliveryMethod: boolean }>>;
  /** Whether the message already has its outcome; inside the transaction, with the contact locked. */
  hasOutcome: (messageId: ChatMessageId) => SellerDone<boolean>;
  recordOutcome: (messageId: ChatMessageId, outcomes: ChatMessageOutcomes) => SellerDone;
}>;

export type RecordTakingInput = Readonly<{
  takingId: string; messageId: ChatMessageId; chatId: ChatId;
  /** What the buyer gave in this message, already checked; null when nothing could be read. */
  data: ReadTakenData | null;
  chosen: ChosenDelivery | null;
  /** `keep` when the message leaves neither an order nor a product alive: the taking is due when it was going to be. */
  due: "now" | "keep";
  /** With `keep` after the message left nothing to order: until when what it declined can still be brought back. */
  keepUntil?: Date;
  reading: ReplyReading | null;
}>;

/** What attaching an order to a taking found. */
export type AttachedOrder = Readonly<{ attached: boolean; /** A capture arrived while it had no order. */ captureWithoutOrder: boolean }>;

/** Gives a new order to the taking of the chat that has none. Inside the caller's transaction, with the chat's contact locked. */
export type AttachOrder = (chatId: ChatId, orderId: OrderId) => Promise<Result<AttachedOrder, ReplyPersistenceError>>;

/** What automatic replies give the reading of a message; `orders` never imports the feature that implements it. */
export type ReplyCapabilities = Readonly<{
  /**
   * Null: feature or setting off, the message reached core before the setting was switched on, or the option only takes orders and the chat has
   * none being taken. Asked once, when the reading starts.
   */
  openReplyReading: (message: Readonly<{ chatId: ChatId; receivedAt: Date; chosenOption: string | null; openOrderId?: OrderId | null }>) => Promise<Result<ReplyReadingContext | null, ReplyPersistenceError>>;
  /** Inside the transaction that records the outcome. */
  recordTurn: (turn: Readonly<{ messageId: ChatMessageId; chatId: ChatId; reading: ReplyReading }>) => Promise<Result<null, ReplyPersistenceError>>;
  /** A message the seller wrote: a handover, or the seller taking the chat back. It records the message's outcome itself. */
  onSellerMessage: (message: SellerMessage, signal: AbortSignal) => Promise<Result<SellerMessageResult, SellerMessageError>>;
  /** Instead of `recordTurn` while an order is being taken: also keeps the data of the message. Inside the outcome's transaction. */
  recordTaking: (input: RecordTakingInput) => Promise<Result<null, ReplyPersistenceError>>;
  attachOrder: AttachOrder;
  /** A capture with no order to register it in. Inside the outcome's transaction. */
  markCaptureWithoutOrder: (takingId: string, at: Date) => Promise<Result<null, ReplyPersistenceError>>;
}>;

/** After the commit of a reading that left a turn. */
export type PublishBuyerReplyDue = (payload: Readonly<{ companyId: CompanyId; chatId: ChatId }>) => Promise<Result<void, EventBusError>>;
