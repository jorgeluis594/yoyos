import { createHash } from "node:crypto";
import type { RegisteredTakenCapture, RegisterTakenCaptureError, RegisterTakenCaptureInput } from "@core/src/features/orders/application/register-taken-capture";
import type { CaptureReading } from "@core/src/features/orders/domain/payment-capture";
import type { ReportedCapture } from "@core/src/features/orders/domain/payment";
import { paymentStandingOf } from "@core/src/features/orders/domain/payment-standing";
import { takenDataOf, type ReadTakenData } from "@core/src/features/orders/domain/taken-words";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { isDeepStrictEqual } from "node:util";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { applyChatActions, type ChatOrderBuyerCopy, changeTargetsOf, needsNewChatOrder, type ChatOrderTarget, type ChatOrderLimits, type ReportOutcome, type ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import { resolveVariant } from "@core/src/features/orders/domain/pending-transitions";
import { lateAnswerOf, productsOfResolutions, type LateAnswer } from "@core/src/features/orders/domain/late-answer";
import { isLiveResolution, type LiveResolution, type PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { OrderItemChanges } from "@core/src/features/orders/domain/order-edit";
import { isRecognized, keepHeld, pendingLife, recognizedPendings, type ChatPending, type ChatPendingId, type ChatPendings, type LastIncomingPhoto, type StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import { checkReaderAnswer, type ChatReadingContext } from "@core/src/features/orders/domain/chat-reading";
import type { ChatMessageFailureCode, ChatMessageOutcome, ChatMessageOutcomes, StoredChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import { chooseSellerNotice, closesLinkCycle, isNoticeDue } from "@core/src/features/orders/domain/seller-notice";
import type { ChatId, OrderChatSource } from "@core/src/features/orders/domain/message-order";
import { diffMessageChanges, type ChangeSeq, type MessageChanges, type OrderItemChange, type OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { type OrderAggregate, type OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import { discountDoubtVariant } from "@core/src/features/orders/domain/message-discounts";
import type { FreeDeliveryTerms, Promotion } from "@shared/discounts";
import { readPricing, saveChatOrder, writeChatOrder } from "@core/src/features/orders/application/write-chat-order";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import type { CompanyId, ContactId, OrderId, OrderItem, OrderItemId } from "@core/src/features/orders/domain/order";
import { nextLastIncomingPhoto } from "@core/src/features/orders/domain/photo-just-sent";
import { checkRequests, checkShownPhoto, type CheckedAction } from "@core/src/features/orders/domain/reader/check-requests";
import { lostRequests } from "@core/src/features/orders/domain/reader/silent-guards";
import { decideChanges, pendingQuantityOf, type DecidedChanges } from "@core/src/features/orders/domain/reader/decide-changes";
import { isHighCertainty, riskOfChecked } from "@core/src/features/orders/domain/reader/decide";
import type { DoubtReason } from "@core/src/features/orders/domain/reader/decision";
import { inheritedMark, withDecisionOnPending } from "@core/src/features/orders/domain/reader/pending-doubt";
import type { ContextMessageRef, QuoteId, RequestRef, StageCall } from "@core/src/features/orders/domain/reader/readings";
import type { MaskedText, MessageTrace, TracePhoto, TraceShadow } from "@core/src/features/orders/domain/reader/trace";
import type { ChatSourceMessage } from "@core/src/features/orders/application/chat-source-message";
import type { ReadChatMessage } from "@core/src/features/orders/application/read-chat-message";
import { buildCheckSnapshot, type SnapshotInput } from "@core/src/features/orders/application/reader/build-check-snapshot";
import { legacyAnswerFor, legacyReadingContextOf } from "@core/src/features/orders/application/reader/legacy-reading";
import type { ReadingContextData, ReadingMessage } from "@core/src/features/orders/application/reader/load-reading-context";
import { runReading, traceStagesOf, type ChainResult, type RunReadingDependencies, type RunReadingError, type StageRecord, type StartedReading } from "@core/src/features/orders/application/reader/run-reading";
import type { ReaderStages } from "@core/src/features/orders/application/reader/stages";
import { awaitShadow } from "@core/src/features/orders/application/reader/legacy-shadow-reader";
import type { BuildMessageTrace, LegacyShadowReader } from "@core/src/features/orders/application/reader/trace-ports";
import type { ShownProduct } from "@core/src/features/orders/application/reading-context";
import type { IdentifyInput, ImageIdentification } from "@core/src/features/products/application/identify-products-in-image";
import type { ScreenshotReading } from "@core/src/features/products/domain/screenshot-reading";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import { maxPendingCandidates } from "@core/src/features/orders/domain/chat-pendings";
import type { MentionCandidates, MentionQuery } from "@core/src/features/products/application/find-mention-candidates";
import type { ProductRef } from "@core/src/features/orders/domain/reader/refs";
import { hasPhotoResult } from "@core/src/features/orders/domain/reader/readings";
import { withPhoto, type MessagePhoto } from "@core/src/features/orders/application/reader/reading-photo";
import type { CheckPhoto } from "@core/src/features/orders/domain/reader/photo-requests";
import type { PhotoSearch } from "@core/src/features/products/domain/photo-search";
import type { TagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import type { CatalogSearchReadiness } from "@core/src/features/products/domain/text-identification";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import type { ImageReadError } from "@core/src/shared/images";
import type { IdentifyProductsError } from "@core/src/features/products/application/identify-products-in-image";
import type { VariantPricing } from "@shared/volume-prices";
import type { SaveScreenshotCaseInput } from "@core/src/features/orders/application/save-screenshot-case";
import { log } from "@core/src/shared/infrastructure/logger";
import type { ReplyCapabilities, ReplyReadingContext, SellerMessageResult, TakingContext } from "@core/src/features/orders/application/reply-capabilities";
import { buildReplyReading, type ReadEvidence } from "@core/src/features/orders/application/build-reply-reading";
import type { ReplyReading } from "@core/src/features/orders/domain/reply-facts";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import type { IntentReading } from "@core/src/features/orders/domain/reader/readings";
import { isChangeNoticeArmed, type ChangeNoticeFacts } from "@core/src/features/orders/domain/change-notice";
import { acceptsOnlyAdditions } from "@core/src/features/orders/domain/message-order";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import { readPendingLifeFacts, type FindDocumentClosedOrderIds } from "@core/src/features/orders/application/pending-life-facts";
import { readShipmentVoucher, type ShipmentVoucherDependencies } from "@core/src/features/orders/application/read-shipment-voucher";
import { applyReception, type AppliedReception, type ReceptionDependencies } from "@core/src/features/orders/application/apply-reception";
import type { FulfillOrderError } from "@core/src/features/orders/application/fulfill-order";
import type { ReceptionReading } from "@core/src/features/orders/domain/reception";
import { settleEditStock, type SettleEditStockDependencies } from "@core/src/features/orders/application/apply-items-edit";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type ContactNotFound = Readonly<{ code: "CONTACT_NOT_FOUND"; message: string }>;
type SellerUnavailable = Readonly<{ code: "SELLER_UNAVAILABLE"; message: string }>;
type MessageAlreadyProcessed = Readonly<{ code: "MESSAGE_ALREADY_PROCESSED"; message: string }>;

export type AppliedChatMessage = Readonly<{ orderId: OrderId | null; createdOrder: boolean; outcomes: ChatMessageOutcomes; pendingsBefore: number; pendingsAfter: number;
  /** Lines this message stored at a tier price: a unit price different from the sale price of a variant that has tiers. */
  repricedLines: number;
  /** The closing rule the message was applied with, and whether the order it found open only took additions. */
  closing: OrderClosing;
  additionsOnly: boolean;
  /** The buyer's text answered a choice the seller had made, so it changed nothing. */
  lateAnswer: Readonly<{ resolutionId: PendingResolutionId; kind: "value_only" | "repeat"; noticed: boolean }> | null;
  /** The first unrecognized pending the message left, which no outcome names. */
  unrecognizedId: ChatPendingId | null;
  /** The message left a turn for an automatic reply, which decides its notice. */
  replyTurn: boolean;
  /** The manual discounts this message removed because they covered the order or an amount reached a changed price. */
  discountsRemoved: Readonly<{ orderDiscount: boolean; lineCount: number }> | null }>;

/** The screenshot reading with what the message did with it: the pending the doubt created and the order the photo added a product to. */
export type PhotoCase = Readonly<{ reading: ScreenshotReading; identification: ImageIdentification; pendingId: ChatPendingId | null; orderId: OrderId | null }>;

/** What one reading did, for the handler's log (section 13). Never text. */
export type ReadingTrace = Readonly<{
  answer: "actions" | "no_intent" | "not_sales" | "doubt" | "fixed";
  actionKinds: readonly string[];
  stageCalls: number;
  decisionKinds: readonly string[];
  doubtfulCount: number;
  urgentCount: number;
  confirmingRun: boolean;
  contextMessages: number;
  queuedMs: number;
  decidedMs: number;
  costUsd: number | null;
  /** What the photo search took and cost; null for a text. */
  photoMs: number | null;
  photoCostUsd: number | null;
  candidateMs: number | null;
  candidateMatchCount: number | null;
  candidatesTimedOut: boolean;
}>;

export type ApplyChatMessageOutcome =
  | Readonly<{ kind: "applied"; orderId: OrderId | null; createdOrder: boolean; outcomes: ChatMessageOutcomes; noticeDue: boolean; pendingsBefore: number; pendingsAfter: number; repricedLines: number; trace: ReadingTrace;
    closing: OrderClosing; additionsOnly: boolean;
    /** What a screenshot reading decided, for the case storage after commit; null for text and for photos with no screenshot reading. */ photoCase: PhotoCase | null;
    replyTurn: boolean; replyDue: boolean }>
  /** A photo of the seller was read as a courier's voucher. */
  | Readonly<{ kind: "voucher"; outcomes: ChatMessageOutcomes; noticeDue: boolean; /** The photo also handed the chat over or took it back. */ replyDue: boolean }>
  | Readonly<{ kind: "already_processed"; noticeDue: boolean; replyDue: boolean }>
  | Readonly<{ kind: "skipped"; reason: "outgoing_message" | "empty_text" | "reader_disabled" }>
  | Readonly<{ kind: "seller_message"; result: "returned" | "handed_over" | "not_handed_over"; replyDue: true; noticeDue: false }>;

export type PermanentChatMessageErrorCode = Exclude<ChatMessageFailureCode, "RETRIES_EXHAUSTED">;
export type RetryableChatMessageErrorCode = "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE" | "QR_READER_UNAVAILABLE" | "EMBEDDER_UNAVAILABLE"
  | "PRODUCT_LOCATOR_UNAVAILABLE" | "PRODUCT_MATCHER_UNAVAILABLE" | "AI_PROVIDER_UNAVAILABLE" | "DEADLINE_EXCEEDED";
export type ApplyChatMessageError = Readonly<{ code: PermanentChatMessageErrorCode | RetryableChatMessageErrorCode; message: string }>;

const retryableCodes: ReadonlySet<string> = new Set<RetryableChatMessageErrorCode>(["PERSISTENCE_UNAVAILABLE", "IMAGE_STORAGE_UNAVAILABLE", "QR_READER_UNAVAILABLE",
  "EMBEDDER_UNAVAILABLE", "PRODUCT_LOCATOR_UNAVAILABLE", "PRODUCT_MATCHER_UNAVAILABLE", "AI_PROVIDER_UNAVAILABLE", "DEADLINE_EXCEEDED"]);
const permanentCodes: ReadonlySet<string> = new Set<PermanentChatMessageErrorCode>(["MESSAGE_NOT_FOUND", "CONTACT_NOT_FOUND", "SELLER_UNAVAILABLE", "CURRENCY_MISMATCH",
  "INVALID_ORDER", "INVALID_STORED_DATA", "INVALID_MATCHER_RESPONSE", "INVALID_EMBEDDING", "INVALID_AI_RESPONSE", "PHOTO_UNAVAILABLE"]);

export const isRetryableChatMessageError = (error: ApplyChatMessageError) => retryableCodes.has(error.code);

/** Every narrow error of the ports a run can fail with; `toApplyError` maps it to the handler's codes. */
type RunFailure = Readonly<{ code: string; message: string; /** Set when a reading stage failed: what the trace of the failed reading is built from. */ trace?: TraceData }>;

/** Narrow errors of the ports become the codes the handler decides on; a lost image is a lost message, and an unknown domain error is an invalid order. */
function toApplyError(error: Readonly<{ code: string; message: string }>): ApplyChatMessageError {
  if (error.code === "IMAGE_NOT_FOUND") return { code: "MESSAGE_NOT_FOUND", message: "The image of the message is not available" };
  if (retryableCodes.has(error.code) || permanentCodes.has(error.code)) return { code: error.code as ApplyChatMessageError["code"], message: error.message };
  return { code: "INVALID_ORDER", message: error.message };
}

export type ChatMessageLimits = ChatOrderLimits & Readonly<{
  /** Pendings without an order expire this long after their last change. */
  pendingTtlMs: number;
  maxReaderProducts: number;
  maxReaderItems: number;
  maxReaderTextChars: number;
  /** How far back a delivered order of the buyer still makes a confirmation doubtful. */
  receptionRecentDays: number;
  /** How many days before a voucher's date an order marked by hand may have been sent with it. */
  voucherSentBeforeDays: number;
}>;

/** What the staged reading adds to the limits: the whole-reading budget, the candidates per mention, the trace retention and the shadow wait. */
export type ReadingLimits = Readonly<{ readingBudgetMs: number; candidatesPerMention: number; /** How far back another chat's photo-added products count as recent for a screenshot. */ recentPhotoMinutes: number; traceRetentionDays: number; shadowWaitMs: number }>;

export type UnverdictedChanges = Readonly<{ open: readonly OrderItemChange[]; lastSeq: number }>;
/** What a chat remembers besides its pendings. */
export type ChatMemory = Readonly<{ lastIncomingPhoto: LastIncomingPhoto | null; lastRequestAt: Date | null }>;

export type ApplyChatMessageDependencies = SettleEditStockDependencies & Readonly<{
  /** Since when the business issues its documents by itself, or null while off: only then is a message read for a request of a business one. */
  findAutomaticIssueSince: () => Promise<Result<Date | null, PersistenceError | InvalidStoredData>>;
  /**
   * Keeps the request in the chat's orders that are neither cancelled nor completed, and in `alsoOrderId`, which the same message may have just
   * completed; without any, in the chat, for its next order.
   */
  saveInvoiceRequest: (chatId: ChatId, alsoOrderId: OrderId | null, at: Date) => Promise<Result<null, PersistenceError>>;
  /** Locks the orders that would take the request, before any other order or the company row is locked. */
  lockInvoiceRequestOrders: (chatId: ChatId) => Promise<Result<null, PersistenceError>>;
  /** Whether a text that no stage read asks for a business document. */
  mentionsInvoice: (text: string) => boolean;
  /** What the buyer's words about having their order need; see `applyReception`. */
  reception: ReceptionDependencies;
  /** What a photo the seller sends needs; see `readShipmentVoucher`. */
  voucher: Omit<ShipmentVoucherDependencies, "sentBeforeDays">;
  /** The company's order closing rule: read once for the reading, and again inside the transaction after the contact lock. */
  findOrderClosing: () => Promise<Result<OrderClosing, PersistenceError | InvalidStoredData>>;
  findDocumentClosedOrderIds: FindDocumentClosedOrderIds<PersistenceError>;
  findOutcome: (messageId: ChatMessageId) => Promise<Result<StoredChatMessageOutcome | null, PersistenceError | InvalidStoredData>>;
  /** Automatic replies; null where no feature answers, and the reading is then the one without them. */
  replies: ReplyCapabilities | null;
  findSourceMessage: (messageId: ChatMessageId) => Promise<Result<ChatSourceMessage | null, PersistenceError | InvalidStoredData>>;
  /** Same shape as findChatOrderTargetForUpdate, without locks: the context the reader sees. */
  findChatOrderTarget: (chatId: ChatId, closing: OrderClosing) => Promise<Result<ChatOrderTarget, PersistenceError | InvalidStoredData>>;
  /** Aggregates of the chat's orders that may have opened for messages after `since`; read only when an orderless pending exists. */
  findChatOrdersOpenedSince: (chatId: ChatId, since: Date) => Promise<Result<readonly OrderAggregate[], PersistenceError | InvalidStoredData>>;
  findChatPendings: (chatId: ChatId) => Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>>;
  findChatPendingsForUpdate: (chatId: ChatId) => Promise<Result<ChatPendings, PersistenceError | InvalidStoredData>>;
  findChatMemory: (chatId: ChatId) => Promise<Result<ChatMemory, PersistenceError | InvalidStoredData>>;
  /** The unrecognized products a later message took the place of; locked, and read only inside the message transaction. */
  findAnsweredUnrecognizedForUpdate: (chatId: ChatId) => Promise<Result<readonly ChatPending[], PersistenceError | InvalidStoredData>>;
  deleteUnrecognizedPendings: (chatId: ChatId, ids: readonly ChatPendingId[]) => Promise<Result<null, PersistenceError>>;
  markUnrecognizedAnswered: (chatId: ChatId, pending: ChatPending, messageId: ChatMessageId) => Promise<Result<null, PersistenceError>>;
  /** Whether the seller wrote in the chat after `after` and not after `until`. */
  hasOutgoingMessageBetween: (chatId: ChatId, after: Date, until: Date) => Promise<Result<boolean, PersistenceError | InvalidStoredData>>;
  /** The chat's choices that are not undone, of the open order or without one and made after `since`; read under the lock. */
  findLiveResolutions: (chatId: ChatId, openOrderId: OrderId | null, since: Date) => Promise<Result<readonly LiveResolution[], PersistenceError | InvalidStoredData>>;
  markResolutionRepeated: (resolutionId: PendingResolutionId, at: Date) => Promise<Result<null, PersistenceError>>;
  saveChatPendings: (chatId: ChatId, pendings: ChatPendings, memory: ChatMemory) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  readImage: (imageId: ImageId, signal: AbortSignal) => Promise<Result<ImageBytes, ImageReadError>>;
  identifyProductsInImage: (input: IdentifyInput, signal: AbortSignal) => Promise<Result<ImageIdentification, IdentifyProductsError>>;
  /** The store's tags, read once per photo and shared with the cascade and the caption's reading; a failure or timeout leaves it empty. */
  findTagVocabulary: () => Promise<Result<TagVocabulary, PersistenceError>>;
  /** Products other chats of the company added by photo since `since`; a failure leaves the list empty. */
  findRecentPhotoProducts: (chatId: ChatId, since: Date) => Promise<Result<readonly ProductId[], PersistenceError>>;
  /** The reading input of section 5.1 step 2: three reads, outside the transaction. */
  loadReadingContext: (message: ReadingMessage, target: ChatOrderTarget, pendings: ChatPendings, photoMemory: LastIncomingPhoto | null, closing: OrderClosing, reply?: ReplyReadingContext | null) => Promise<Result<ReadingContextData, PersistenceError | InvalidStoredData>>;
  /** All the mentions of a message in one statement; a timeout is a result, not an error. */
  findMentionCandidates: (mentions: readonly MentionQuery[]) => Promise<Result<MentionCandidates, PersistenceError>>;
  findProductsForReading: (productIds: readonly ProductId[]) => Promise<Result<readonly ProductForReading[], PersistenceError | InvalidStoredData>>;
  /** For the photo that matched nothing: silent while the catalog cannot recognize photos at all. */
  catalogSearchReadiness: () => Promise<Result<CatalogSearchReadiness, PersistenceError>>;
  /** Null without a model provider and no fake configured: texts are skipped and captions ignored. */
  stages: ReaderStages | null;
  /** The legacy single reader: only for the fixed answer of a photo with no readable caption, until T17. */
  readChatMessage: ReadChatMessage | null;
  /** The reading deadline: one signal for the whole reading that carries its budget and log ids (`createReadingDeadline`). */
  createDeadline: (budgetMs: number, meta: Readonly<{ companyId: string; messageId: string }>, jobSignal: AbortSignal) => AbortSignal;
  /** A signal that also aborts with `extra` and keeps the reading's budget and ids (`withAbort`). */
  withAbort: (reading: AbortSignal, extra: AbortSignal) => AbortSignal;
  /** Sale price and tiers of the lines a message adds or changes, read once under the lock. */
  findVariantPricing: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, VariantPricing>, PersistenceError | InvalidStoredData>>;
  /** Discounts capabilities, joined to the message transaction: promotions of the products a message brings in and the free deliveries its delivery can get. */
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, ActiveDiscountsError>>;
  activeFreeDeliveries: () => Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>>;
  reportChatDiscountsRemoved: (event: Readonly<{ companyId: CompanyId; orderId: OrderId; messageId: ChatMessageId; orderDiscount: boolean; lineCount: number }>) => void;
  transaction: <T, E extends Readonly<{ code: string; message: string }>>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceError>>;
  lockContact: (contactId: ContactId) => Promise<Result<null, PersistenceError | ContactNotFound>>;
  ensureCustomerForContact: (contactId: ContactId) => Promise<Result<Readonly<{ customerId: CustomerId; buyer: ChatOrderBuyerCopy }>, PersistenceError | ContactNotFound>>;
  findChatOrderTargetForUpdate: (chatId: ChatId, closing: OrderClosing) => Promise<Result<ChatOrderTarget, PersistenceError | InvalidStoredData>>;
  /** A WhatsApp order belongs to the main branch, whoever works on it. */
  mainBranchId: () => Promise<Result<BranchId, PersistenceError | InvalidStoredData>>;
  allocateNumber: () => Promise<Result<OrderNumber, PersistenceError>>;
  saveNewOrder: (order: OrderAggregate, link: OrderChatSource) => Promise<Result<null, PersistenceError | SellerUnavailable>>;
  saveItemChanges: (order: OrderAggregate, changes: OrderItemChanges) => Promise<Result<null, PersistenceError>>;
  /** `linkChangeNotice`: the message's notice closes the «Pedido #N cambió» cycle. */
  recordOrderMessage: (orderId: OrderId, messageId: ChatMessageId, linkChangeNotice: boolean) => Promise<Result<null, PersistenceError | MessageAlreadyProcessed>>;
  /** The order's changes that no one judged yet and no message superseded, and its highest change `seq`; plain reads under the order lock. */
  findUnverdictedChanges: (orderId: OrderId) => Promise<Result<UnverdictedChanges, PersistenceError | InvalidStoredData>>;
  /** True when a link action is newer than the last message whose notice closed a cycle; two indexed single-row reads under the order lock. */
  findChangeNoticeFacts: (orderId: OrderId) => Promise<Result<ChangeNoticeFacts, PersistenceError>>;
  /** Writes the change rows, the supersessions and the touched pendings of the message; after `recordOrderMessage`. */
  saveMessageChanges: (changes: MessageChanges) => Promise<Result<null, PersistenceError>>;
  newChangeId: () => OrderItemChangeId;
  recordOutcome: (record: Readonly<{ messageId: ChatMessageId; outcomes: ChatMessageOutcomes; createdAt?: Date; noticeDecision?: NoticeDecision }>) => Promise<Result<null, PersistenceError | InvalidStoredData | MessageAlreadyProcessed>>;
  newOrderId: () => OrderId;
  newItemId: () => OrderItemId;
  newPendingId: () => ChatPendingId;
  clock: () => Date;
  /** Pure builder of the trace and the new masked texts (after commit). */
  buildMessageTrace: BuildMessageTrace;
  /** After commit, best effort: a failure logs `reader_trace_save_failed` and never fails the job. */
  saveMessageTrace: (trace: MessageTrace, masks: readonly MaskedText[]) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  /** In the reader transaction, one set-based statement: the product that completed a screenshot doubt's pending, for the case that holds it. A message without such a pending sends no query. */
  /** What the text of the photo says when it is a payment; null for any other photo and when it cannot be read. */
  readCapture: (bytes: Uint8Array, signal: AbortSignal) => Promise<CaptureReading | null>;
  /** Registers a capture as a reported payment; it joins the transaction of the caller. */
  registerTakenCapture: (input: RegisterTakenCaptureInput, access: Readonly<{ companyId: CompanyId }>) => Promise<Result<RegisteredTakenCapture, RegisterTakenCaptureError>>;
  recordCaseResolution: (pendingId: ChatPendingId, productId: ProductId) => Promise<Result<null, PersistenceError>>;
  /** After commit, best effort: keeps the screenshot read as a case. A failure logs `screenshot_case_save_failed` and never fails the job. */
  savePhotoSearch: (messageId: ChatMessageId, search: PhotoSearch) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  saveScreenshotCase: (input: SaveScreenshotCaseInput) => Promise<Result<null, PersistenceError | InvalidStoredData>>;
  /** Phase 5 only; null when off. */
  shadowReader: LegacyShadowReader | null;
  limits: ChatMessageLimits & ReadingLimits;
}>;

type Input = Readonly<{ companyId: CompanyId; messageId: ChatMessageId }>;
type RunError = FulfillOrderError | ActiveDiscountsError | PersistenceError | InvalidStoredData | ContactNotFound | SellerUnavailable | MessageAlreadyProcessed | OrderDomainError | RegisterTakenCaptureError;

/** Placeholder of `NewChatOrderSeed.number` when `needsNewChatOrder` says no order is created. */
const unusedNumber = 0 as OrderNumber;
/** The same for its branch. */
const unusedBranch = "" as BranchId;

/** With a decision stored, it rules: undecided waits for the reply, `none` says nothing and a decided notice goes out once. */
const dueOf = ({ outcomes, noticeSentAt, noticeDecision }: StoredChatMessageOutcome): Readonly<{ noticeDue: boolean; replyDue: boolean }> => {
  if (!noticeDecision) return { noticeDue: isNoticeDue(outcomes, noticeSentAt), replyDue: false };
  return { noticeDue: noticeDecision.kind !== "undecided" && noticeDecision.kind !== "none" && !noticeSentAt, replyDue: noticeDecision.kind === "undecided" };
};
const hasChanges = (changes: OrderItemChanges) => changes.added.length + changes.updated.length + changes.removedItemIds.length > 0;
/** A text or caption the reader can read: with at least one letter or digit; symbols and emoji alone count as no text. */
export const hasReadableText = (text: string | null): text is string => text !== null && /[\p{L}\p{N}]/u.test(text);

/** The chat's order and its alive pendings as the reader sees them: unlocked, and the transaction decides again under lock. */
type ChatState = Readonly<{ target: ChatOrderTarget; pendings: ChatPendings; memory: ChatMemory; closing: OrderClosing;
  /** The chat has an order that waits for delivery, so the message is also read for what it says of having it. */
  awaitsDelivery: boolean;
  /** Automatic issue is on, so the message is also read for a request of a business document. */
  asksInvoice: boolean }>;
/** The locked state the checks and the decision read. */
type Locked = Readonly<{ target: ChatOrderTarget; alive: readonly StoredChatPending[]; memory: ChatMemory }>;
type Decision = Readonly<{ actions: readonly [ResolvedChatAction, ...ResolvedChatAction[]]; decided: DecidedChanges | null; /** The products the decision used for the message's photo, when they may differ from the shown ones. */ photoProductIds?: readonly ProductId[] }>;

/** What the transaction applies and how, decided on the locked state. */
type Plan = Readonly<{
  decide: (locked: Locked) => Decision;
  /** The message was read with intent `requests`: it sets `lastRequestAt`. */
  intentRequests: boolean;
  kind: "text" | "photo";
  /** The intent could not tell what the whole message asks for, if anything. */
  unsure?: true;
  shownProductIds: readonly ProductId[];
  /** Which request each variant's change belongs to, to point its row at the request's quote. */
  quoteIds: ReadonlyMap<string, QuoteId>;
  /** What the search of a photo message answered, stored with its outcome; absent for a text. */
  photoSearch?: PhotoSearch;
  /** What the stages read and answered, for the turn of an automatic reply. */
  evidence?: ReadEvidence;
  /** Whether the photo may be a payment screenshot; only of a message read with automatic replies on. */
  payment?: ReplyReading["payment"];
  /** The photo is a payment capture of the order being taken. */
  capture?: PlannedCapture;
  /** A photo looked at for a capture during a taking: who took it for a payment (null: nobody) and what reading its text took. */
  captureLook?: Readonly<{ by: "text" | "ai" | null; ocrMs: number }>;
}>;

/** What the after-commit steps need of the reading. */
type TraceData = Readonly<{
  intent: Parameters<BuildMessageTrace>[0]["intent"];
  /** What the intent stage answered, when the reading acted on something else. */
  said?: IntentReading;
  context: ReadingContextData | null;
  photo: TracePhoto | null;
  started: StartedReading | null;
  /** Every stage call so far; the confirming chain keeps adding while it runs. */
  records: readonly StageRecord[];
  confirmingRun: boolean;
  startedAt: Date;
  answer: ReadingTrace["answer"];
  actionKinds: readonly string[];
}>;
type Staged = Readonly<{ plan: Plan; data: TraceData; photoCase?: Readonly<{ reading: ScreenshotReading; identification: ImageIdentification }>; /** The unlocked checks already hold a text miss, so the catalog readiness decides their silence. */ hasTextMiss: boolean }>;
type Applied = Readonly<{ applied: AppliedChatMessage; decided: DecidedChanges | null; commitAt: Date; reception: AppliedReception | null }>;

type PlannedCapture = ReportedCapture;

const emptyData = (startedAt: Date, answer: ReadingTrace["answer"] = "no_intent"): TraceData =>
  ({ intent: null, context: null, photo: null, started: null, records: [], confirmingRun: false, startedAt, answer, actionKinds: [] });

const reportPlan = (outcome: ReportOutcome, kind: Plan["kind"] = "text"): Plan => ({ decide: () => ({ actions: [{ kind: "report", outcome }], decided: null }), intentRequests: false, kind, shownProductIds: [], quoteIds: new Map() });

/** Reads one message of a chat, decides what it asks of the chat's order and pendings and applies it in one transaction. */
export async function applyChatMessage(input: Input, deps: ApplyChatMessageDependencies, signal: AbortSignal): Promise<Result<ApplyChatMessageOutcome, ApplyChatMessageError>> {
  const processed = await deps.findOutcome(input.messageId);
  if (!processed.success) return err(toApplyError(processed.error));
  if (processed.data) return ok({ kind: "already_processed", ...dueOf(processed.data) });
  const found = await deps.findSourceMessage(input.messageId);
  if (!found.success) return err(toApplyError(found.error));
  const message = found.data;
  if (!message || message.companyId !== input.companyId) return err({ code: "MESSAGE_NOT_FOUND", message: "Message is not available" });
  if (message.direction === "outgoing") return applySellerMessage(message, deps, signal);
  // A photo that could not be brought has nothing to read, and the seller has to know.
  if (message.type === "image" && !message.imageId) return err({ code: "PHOTO_UNAVAILABLE", message: "The photo of the message is not available" });
  if (!message.imageId && !hasReadableText(message.text)) return ok({ kind: "skipped", reason: "empty_text" });
  if (!message.imageId && !deps.stages) return ok({ kind: "skipped", reason: "reader_disabled" });
  const startedAt = deps.clock();
  const reading = deps.createDeadline(deps.limits.readingBudgetMs, { companyId: message.companyId, messageId: message.id }, signal);
  // The shadow starts with the reading, on its own signal, and never applies anything; it is aborted when the call ends.
  const shadowEnd = new AbortController();
  const shadow = deps.shadowReader ? deps.shadowReader(message, AbortSignal.any([signal, AbortSignal.timeout(deps.limits.readingBudgetMs), shadowEnd.signal])) : null;
  try {
    const state = await loadChatState(message.chatId, deps);
    if (!state.success) return err(toApplyError(state.error));
    const reply = await openReply(message, state.data.target.kind === "open" ? state.data.target.order.id : null, deps);
    // A row picked in a list of Yoyos says by itself what it means: no AI reads it.
    const picked = Boolean(reply?.taking && message.chosenOption);
    const staged: Result<Staged, RunFailure> = picked ? ok({ plan: reportPlan({ kind: "no_intent" }), data: emptyData(startedAt), hasTextMiss: false })
      : message.imageId ? await applyPhoto(message, message.imageId, state.data, deps, reading, startedAt, reply) : await applyText(message, state.data, deps, reading, startedAt, reply);
    if (!staged.success) {
      if (staged.error.trace) await afterCommit(message, staged.error.trace, null, null, shadow, deps);
      return staged.error.code === "MESSAGE_ALREADY_PROCESSED" ? rereadProcessed(input.messageId, deps) : err(toApplyError(staged.error));
    }
    // A text miss stays silent while the company's catalog cannot answer (no active products, or only hidden ones): the readiness is read only when the unlocked checks already hold a miss,
    // like the photo miss path reads it. A failed readiness read fails the message, like the old path did.
    let plan = staged.data.plan;
    if (staged.data.hasTextMiss) {
      const readiness = await deps.catalogSearchReadiness();
      if (!readiness.success) return err(toApplyError(readiness.error));
      if (readiness.data === "no_active_products" || readiness.data === "all_products_hidden") plan = withSilentTextMisses(plan);
    }
    const turn = reply ? { said: staged.data.data.said ?? staged.data.data.intent, taking: reply.taking } : null;
    const reception = staged.data.data.started?.reception ?? null;
    // Any doubt counts as asked: a personal document issued in place of a business one cannot be undone.
    const requested = staged.data.data.started?.invoiceRequested;
    // A text the intent did not answer about is still looked at for the words.
    const invoiceAsked = requested !== undefined ? requested !== "no"
      : state.data.asksInvoice && deps.mentionsInvoice((message.imageId ? message.caption : message.text) ?? "");
    const committed = await deps.transaction(input.companyId, () => applyInTransaction(message, plan, turn, { reception, invoiceAsked }, deps));
    if (!committed.success) return committed.error.code === "MESSAGE_ALREADY_PROCESSED" ? rereadProcessed(input.messageId, deps) : err(toApplyError(committed.error));
    const { applied, decided, commitAt, reception: received } = committed.data;
    if (received) log.info({ event: "chat_reception_decided", companyId: input.companyId, chatId: message.chatId, messageId: input.messageId, orderNumber: received.orderNumber,
      reading: received.reading, confirmed: received.confirmed, result: received.result, reason: received.reason }, "chat_reception_decided");
    if (applied.discountsRemoved && applied.orderId)
      deps.reportChatDiscountsRemoved({ companyId: input.companyId, orderId: applied.orderId, messageId: input.messageId, ...applied.discountsRemoved });
    if (applied.lateAnswer) log.info({ event: "chat_late_answer_ignored", companyId: input.companyId, chatId: message.chatId, messageId: input.messageId, ...applied.lateAnswer }, "chat_late_answer_ignored");
    const trace = await afterCommit(message, staged.data.data, decided, commitAt, shadow, deps);
    if (turn) reportMissingFacts(message, turn.said, staged.data.data.records);
    if (plan.captureLook) reportCaptureRead(message, plan, applied);
    const sameModelProducts = plan.photoSearch?.products.filter(({ role }) => role === "same_model").length ?? 0;
    for (const { checked } of decided?.decided ?? []) {
      if (checked.photoChoice) log.info({ event: "reader_photo_product_chosen", companyId: input.companyId, messageId: input.messageId, ...checked.photoChoice, sameModelProducts }, "reader_photo_product_chosen");
    }
    const photoCase = photoCaseOf(staged.data.photoCase, applied);
    if (photoCase) await keepScreenshotCase(message, photoCase, deps);
    return ok({ kind: "applied", orderId: applied.orderId, createdOrder: applied.createdOrder, outcomes: applied.outcomes, noticeDue: !waitsForReply(applied) && chooseSellerNotice(applied.outcomes) !== null,
      replyTurn: applied.replyTurn, replyDue: applied.replyTurn,
      pendingsBefore: applied.pendingsBefore, pendingsAfter: applied.pendingsAfter, repricedLines: applied.repricedLines, closing: applied.closing, additionsOnly: applied.additionsOnly, trace, photoCase });
  } finally {
    shadowEnd.abort();
  }
}

/** What a photo of a taking turned out to be; of a capture only whether its amount and its operation number were read. */
function reportCaptureRead(message: ChatSourceMessage, plan: Plan, applied: AppliedChatMessage) {
  log.info({ event: "payment_capture_read", companyId: message.companyId, messageId: message.id, by: plan.captureLook!.by,
    result: applied.outcomes.find(({ kind }) => captureOutcomes.has(kind))?.kind ?? "not_payment",
    hasAmount: Boolean(plan.capture?.amount), hasOperationNumber: Boolean(plan.capture?.operationNumber), ocrMs: plan.captureLook!.ocrMs }, "payment_capture_read");
}

/** What the hand over or the return of the chat leaves recorded; empty when the message changes nothing for the takings. */
function takingOutcomesOf(result: SellerMessageResult): readonly ChatMessageOutcome[] {
  if (result.kind === "ignored") return [];
  if (result.kind === "not_handed_over") return [{ kind: "not_handed_over", reason: result.reason }];
  return [{ kind: result.kind === "returned" ? "seller_returned" : "handed_over" }];
}

/**
 * What the seller wrote: nothing to the order. It may hand the chat to Yoyos or take it back, and a photo is also read as the voucher of a
 * package they left with a courier. A message has one record of outcomes, so that of a photo is written once with both.
 */
async function applySellerMessage(message: ChatSourceMessage, deps: ApplyChatMessageDependencies, signal: AbortSignal): Promise<Result<ApplyChatMessageOutcome, ApplyChatMessageError>> {
  const skipped = ok({ kind: "skipped", reason: "outgoing_message" } as const);
  const photo = message.type === "image";
  let handover: SellerMessageResult = { kind: "ignored" };
  if (deps.replies) {
    const read = await deps.replies.onSellerMessage({ messageId: message.id, companyId: message.companyId, chatId: message.chatId, contactId: message.contactId,
      externalId: message.externalId, text: message.text ?? message.caption, sentAt: message.sentAt ?? message.receivedAt, receivedAt: message.receivedAt,
      fromHistory: message.fromHistory, ...(photo ? { outcomeRecordedByCaller: true as const } : {}) }, signal);
    if (!read.success) return err(toApplyError(read.error));
    handover = read.data;
  }
  const answered = handover.kind === "ignored" ? null : ok({ kind: "seller_message" as const, result: handover.kind, replyDue: true as const, noticeDue: false as const });
  if (!photo) return answered ?? skipped;
  const own = takingOutcomesOf(handover);
  const recordOutcome: ShipmentVoucherDependencies["recordOutcome"] = (record) => deps.voucher.recordOutcome({ ...record, outcomes: [...record.outcomes, ...own] });
  const read = await readShipmentVoucher(message, { ...deps.voucher, recordOutcome, sentBeforeDays: deps.limits.voucherSentBeforeDays }, signal);
  if (!read.success) return read.error.code === "MESSAGE_ALREADY_PROCESSED" ? rereadProcessed(message.id, deps) : err(toApplyError(read.error));
  if (!read.data) {
    const [first, ...rest] = own;
    if (!first) return skipped;
    const recorded = await deps.voucher.transaction(message.companyId, () => deps.voucher.recordOutcome({ messageId: message.id, outcomes: [first, ...rest], createdAt: deps.clock() }));
    if (!recorded.success) return recorded.error.code === "MESSAGE_ALREADY_PROCESSED" ? rereadProcessed(message.id, deps) : err(toApplyError(recorded.error));
    return answered!;
  }
  const { outcomes, log: entry } = read.data;
  log.info({ event: "chat_voucher_decided", companyId: message.companyId, chatId: message.chatId, messageId: message.id, ...entry }, "chat_voucher_decided");
  return ok({ kind: "voucher", outcomes, noticeDue: chooseSellerNotice(outcomes) !== null, replyDue: handover.kind !== "ignored" });
}

/** A turn holds the notice of its message until the reply is decided; a capture is told at once. */
const captureOutcomes: ReadonlySet<ChatMessageOutcome["kind"]> = new Set(["payment_captured", "payment_repeated", "capture_without_order", "photo_unknown"]);
const waitsForReply = ({ replyTurn, outcomes }: AppliedChatMessage) => replyTurn && !outcomes.some(({ kind }) => captureOutcomes.has(kind));

/** A failed read of the reply context reads the message as with the setting off: it never stops or delays an order. */
async function openReply(message: ChatSourceMessage, openOrderId: OrderId | null, deps: ApplyChatMessageDependencies): Promise<ReplyReadingContext | null> {
  if (!deps.replies) return null;
  const opened = await deps.replies.openReplyReading({ chatId: message.chatId, receivedAt: message.receivedAt, chosenOption: message.chosenOption, openOrderId });
  if (opened.success) return opened.data;
  log.warn({ event: "reply_reading_unavailable", companyId: message.companyId, messageId: message.id, errorCode: opened.error.code }, "reply_reading_unavailable");
  return null;
}

/** A text was read with automatic replies on and its facts did not come or were invalid. */
function reportMissingFacts(message: ChatSourceMessage, said: IntentReading | null, records: readonly StageRecord[]): void {
  if (!said || (said.reply && said.reply.facts !== "unavailable")) return;
  const promptVersion = records.find(({ stage }) => stage === "intent")?.call?.promptVersion ?? null;
  log.warn({ event: "buyer_reply_facts_missing", companyId: message.companyId, messageId: message.id, promptVersion }, "buyer_reply_facts_missing");
}

function photoCaseOf(staged: Staged["photoCase"], applied: AppliedChatMessage): PhotoCase | null {
  if (!staged) return null;
  const created = applied.outcomes.find((outcome) => outcome.kind === "pending_created");
  const added = applied.outcomes.some((outcome) => outcome.kind === "added");
  return { ...staged, pendingId: created && "pendingId" in created ? created.pendingId : applied.unrecognizedId, orderId: added ? applied.orderId : null };
}

/** After commit and after the trace: the case insert never fails the message, and its own failure is already logged by the use case. */
async function keepScreenshotCase(message: ChatSourceMessage, photoCase: PhotoCase, deps: ApplyChatMessageDependencies): Promise<void> {
  try {
    await deps.saveScreenshotCase({ companyId: message.companyId, messageId: message.id, chatId: message.chatId, orderId: photoCase.orderId, pendingId: photoCase.pendingId,
      messageAt: message.receivedAt, reading: photoCase.reading, identification: photoCase.identification });
  } catch (cause) {
    log.error({ event: "screenshot_case_save_failed", companyId: message.companyId, messageId: message.id, errorCode: "UNEXPECTED", err: cause }, "screenshot_case_save_failed");
  }
}

/** The product each pending completed by this message's decided actions ended with: the first item's product when the pending was split into several. */
function completedPendingProducts(outcomes: ChatMessageOutcomes, actions: readonly ResolvedChatAction[]): ReadonlyMap<ChatPendingId, ProductId> {
  const products = new Map<ChatPendingId, ProductId>();
  for (const outcome of outcomes) {
    if (outcome.kind !== "pending_completed" || products.has(outcome.pendingId)) continue;
    const action = actions.find((candidate) => candidate.kind === "advance_pending" && candidate.request.pendingId === outcome.pendingId);
    if (action?.kind === "advance_pending") products.set(outcome.pendingId, action.request.productId);
  }
  return products;
}

/** The transaction rolled back because another run recorded the message first. */
async function rereadProcessed(messageId: ChatMessageId, deps: ApplyChatMessageDependencies): Promise<Result<ApplyChatMessageOutcome, ApplyChatMessageError>> {
  const winner = await deps.findOutcome(messageId);
  if (!winner.success) return err(toApplyError(winner.error));
  return winner.data ? ok({ kind: "already_processed", ...dueOf(winner.data) })
    : err({ code: "PERSISTENCE_UNAVAILABLE", message: "Processed message is not visible" });
}

/** The chat orders that may have opened after the oldest orderless pending changed; read only when such a pending exists. */
async function readOpenedSince(set: ChatPendings, chatId: ChatId, deps: ApplyChatMessageDependencies): Promise<Result<readonly OrderAggregate[], PersistenceError | InvalidStoredData>> {
  const orderless = set.pendings.filter((pending) => !pending.order);
  if (!orderless.length) return ok([]);
  return deps.findChatOrdersOpenedSince(chatId, new Date(Math.min(...orderless.map((pending) => pending.lastChangedAt.getTime()))));
}

async function loadChatState(chatId: ChatId, deps: ApplyChatMessageDependencies): Promise<Result<ChatState, PersistenceError | InvalidStoredData>> {
  const closing = await deps.findOrderClosing();
  if (!closing.success) return closing;
  const target = await deps.findChatOrderTarget(chatId, closing.data);
  if (!target.success) return target;
  const stored = await deps.findChatPendings(chatId);
  if (!stored.success) return stored;
  const memory = await deps.findChatMemory(chatId);
  if (!memory.success) return memory;
  const openedSince = await readOpenedSince(stored.data, chatId, deps);
  if (!openedSince.success) return openedSince;
  const facts = await readPendingLifeFacts(stored.data.pendings, target.data, openedSince.data, closing.data, deps.findDocumentClosedOrderIds);
  if (!facts.success) return facts;
  const life = pendingLife(stored.data, facts.data, deps.clock(), deps.limits.pendingTtlMs);
  const awaiting = await deps.reception.findOrdersAwaitingDelivery(chatId);
  if (!awaiting.success) return awaiting;
  const issuing = await deps.findAutomaticIssueSince();
  if (!issuing.success) return issuing;
  return ok({ target: target.data, pendings: { ...stored.data, pendings: life.alive }, memory: memory.data, closing: closing.data, awaitsDelivery: awaiting.data.length > 0,
    asksInvoice: issuing.data !== null });
}

/** Tells the intent stage what else to read; with nothing to add, the context is exactly as it was. */
const readingContextFor = (context: ReadingContextData, state: ChatState): ReadingContextData =>
  state.awaitsDelivery || state.asksInvoice
    ? { ...context, input: { ...context.input, ...(state.awaitsDelivery ? { awaitsDelivery: true as const } : {}), ...(state.asksInvoice ? { asksInvoice: true as const } : {}) } }
    : context;

const readingMessageOf = (message: ChatSourceMessage): ReadingMessage => message;

const textTooLong = (): ReportOutcome => ({ kind: "invalid_action", orderId: null, reason: "text_too_long" });

async function applyText(message: ChatSourceMessage, state: ChatState, deps: ApplyChatMessageDependencies, signal: AbortSignal, startedAt: Date, reply: ReplyReadingContext | null): Promise<Result<Staged, RunFailure>> {
  const text = message.text ?? "";
  if (text.length > deps.limits.maxReaderTextChars) return ok({ plan: reportPlan(textTooLong()), data: emptyData(startedAt), hasTextMiss: false });
  const context = await deps.loadReadingContext(readingMessageOf(message), state.target, state.pendings, state.memory.lastIncomingPhoto, state.closing, reply);
  if (!context.success) return context;
  return readStaged({ message, state, deps, signal, startedAt, context: readingContextFor(context.data, state), kind: "text", shown: [], photo: null });
}

type StagedRead = Readonly<{
  message: ChatSourceMessage; state: ChatState; deps: ApplyChatMessageDependencies; signal: AbortSignal; startedAt: Date; context: ReadingContextData;
  kind: "text" | "photo_product" | "photo_not_product"; shown: readonly ShownProduct[]; photo: TracePhoto | null;
  /** The store's tags when the photo path already read them. */
  vocabulary?: TagVocabulary;
  messagePhoto?: MessagePhoto;
}>;

const runDependenciesOf = (deps: ApplyChatMessageDependencies): RunReadingDependencies => ({ stages: deps.stages!, findMentionCandidates: deps.findMentionCandidates,
  findProductsForReading: deps.findProductsForReading, findTagVocabulary: deps.findTagVocabulary, candidatesPerMention: deps.limits.candidatesPerMention, withAbort: deps.withAbort });

/** A failed reading keeps what it did for the trace of the failed message. */
const readingFailure = (read: StagedRead, { records, intent, ...error }: RunReadingError): Result<never, RunFailure> =>
  err({ ...error, trace: { intent, context: read.context, photo: read.photo, started: null, records, confirmingRun: false, startedAt: read.startedAt, answer: "no_intent", actionKinds: [] } });

/** Worth the confirming reading: a sure high-risk action, or a sure quantity on a pending (a disagreement makes it «Con duda»). */
const isHigh = (checked: CheckedAction) => isHighCertainty(checked.signals) && (riskOfChecked(checked) === "high" || pendingQuantityOf(checked.action) !== null);

/** The three stages, then the plan the transaction applies: the checks and the decision run again there, on the locked state. */
async function readStaged(read: StagedRead): Promise<Result<Staged, RunFailure>> {
  const { deps, context, state, shown } = read;
  const runDeps = runDependenciesOf(deps);
  const shownIds = shown.map(({ productId }) => productId);
  const started = await runReading(runDeps, context, shownIds, read.signal, { ...read.vocabulary ? { vocabulary: read.vocabulary } : {}, ...read.messagePhoto ? { photo: read.messagePhoto } : {} });
  if (!started.success) return readingFailure(read, started.error);
  const { primary } = started.data;
  for (const drop of primary.quoteDrops) log.debug({ event: "reader_quote_dropped", companyId: read.message.companyId, messageId: read.message.id, ...drop }, "reader_quote_dropped");
  const data: TraceData = { intent: primary.intent, ...(primary.said ? { said: primary.said } : {}), context, photo: read.photo, started: started.data, records: started.data.records, confirmingRun: false, startedAt: read.startedAt, answer: "no_intent", actionKinds: [] };
  if (read.kind === "photo_product" && shown.length > 0 && (primary.intent.kind !== "requests" || !primary.chain)) {
    // The photo is the request: a caption that reads as no intent or as not about sales, or that cannot be read, leaves the shown products added (or pending), with a doubt for the unreadable one.
    const fixed = await fixedPhoto(read.message, shown, primary.intent.kind !== "no_intent" && primary.intent.kind !== "not_sales", state, deps, read.signal, read.startedAt, read.photo!);
    return fixed.success ? ok({ plan: fixed.data.plan, data: { ...data, answer: "fixed", actionKinds: fixed.data.data.actionKinds }, hasTextMiss: false }) : fixed;
  }
  if (primary.intent.kind === "no_intent") return ok({ plan: reportPlan({ kind: "no_intent" }, read.kind === "text" ? "text" : "photo"), data, hasTextMiss: false });
  if (primary.intent.kind === "not_sales") return ok({ plan: reportPlan({ kind: "not_sales" }, read.kind === "text" ? "text" : "photo"), data: { ...data, answer: "not_sales" }, hasTextMiss: false });
  if (primary.intent.kind === "unsure" || !primary.chain) return ok({ plan: { ...reportPlan({ kind: "reader_doubt", orderId: null }, read.kind === "text" ? "text" : "photo"), ...(primary.intent.kind === "unsure" ? { unsure: true as const } : {}) }, data: { ...data, answer: "doubt" }, hasTextMiss: false });
  const chain = primary.chain;
  const language = primary.intent.language;
  const extracted = new Set([...chain.requests.map(({ request }) => request.request), ...chain.absorbed ?? []]);
  const checkPhoto = checkPhotoOf(read, primary.droppedRequests.length === 0 && primary.intents.every(({ id }) => extracted.has(id)));
  const snapshotOf = (locked: Pick<Locked, "target" | "alive" | "memory">) => buildCheckSnapshot({ kind: read.kind, language, reading: context.input, products: primary.catalog.products, shown, ...checkPhoto ? { checkPhoto } : {},
    target: locked.target, alive: locked.alive, memory: locked.memory.lastIncomingPhoto, photo: context.photoOutcome ? { ref: context.photoOutcome.ref as ContextMessageRef, outcome: context.photoOutcome.outcome, search: context.photoOutcome.search } : null } satisfies SnapshotInput);
  // Early look on the unlocked state: the confirming chain is only worth waiting for when some high-risk action is otherwise sure.
  const early = checkRequests(chain.requests, chain.resolutions, snapshotOf({ target: state.target, alive: recognizedPendings(state.pendings.pendings), memory: state.memory }));
  let confirming: ChainResult | null = null;
  if (started.data.confirming) {
    if (early.some(isHigh)) confirming = await started.data.confirming.result;
    else started.data.confirming.abort();
  }
  const confirmingRun = confirming !== null;
  const quoteIds = new Map<string, QuoteId>();
  chain.requests.forEach(({ request }, index) => quoteIds.set(request.request, index as QuoteId));
  const plan: Plan = { intentRequests: true, kind: read.kind === "text" ? "text" : "photo", shownProductIds: shownIds, quoteIds,
    evidence: { input: context.input, requests: chain.requests, resolutions: chain.resolutions, products: primary.catalog.products },
    decide: (locked) => {
      const snapshot = snapshotOf(locked);
      const checks = checkRequests(chain.requests, chain.resolutions, snapshot);
      const confirmed = confirming ? checkRequests(confirming.requests, confirming.resolutions, snapshot) : null;
      const lost = read.kind === "photo_not_product" ? [] : lostRequests(primary.droppedRequests, primary.intents.map(({ id }) => id), checks, chain.absorbed);
      const decided = decideChanges([...checks, ...lost, ...checkShownPhoto(snapshot, chain.requests, chain.resolutions), ...tooManyActions(primary.overflow)], confirmed, { captionUnread: primary.questionCaption === true });
      const actions = nonEmpty(decided.actions, { kind: "report", outcome: { kind: "no_intent" } });
      return { actions, decided, ...checkPhoto?.sameModels.length ? { photoProductIds: productsUsed(actions, shownIds, checkPhoto.sameModels) } : {} };
    } };
  return ok({ plan, data: { ...data, confirmingRun, answer: "actions", actionKinds: chain.requests.map(({ request }) => request.kind) }, hasTextMiss: read.kind === "text" && early.some(({ action }) => isTextMiss(action)) });
}

/** What the checks know of the photos the stages could point at; absent when neither the message nor its context has one. */
function checkPhotoOf({ context, messagePhoto }: StagedRead, complete: boolean): CheckPhoto | null {
  const input = withPhoto(context.input, messagePhoto ?? null);
  if (!hasPhotoResult(input)) return null;
  const earlier = input.context.flatMap(({ photo }) => photo?.products ?? []).map(({ ref, productId }) => [ref, { productId, current: false }] as const);
  const own = (input.photo?.products ?? []).map(({ ref, productId }) => [ref, { productId, current: true }] as const);
  return { askedValues: messagePhoto?.search.askedValues ?? [], complete, refs: new Map<ProductRef, Readonly<{ productId: ProductId; current: boolean }>>([...earlier, ...own]),
    sameModels: (messagePhoto?.search.products ?? []).flatMap(({ productId, role, confidence, shows }) => (role === "same_model" ? [{ productId, confidence: confidence ?? 0, shows }] : [])) };
}

/** The products the decision used for the photo, which is what the photo leaves; the ones it showed when the decision used none. Another product the caption names is not the photo's. */
function productsUsed(actions: readonly ResolvedChatAction[], shownIds: readonly ProductId[], sameModels: CheckPhoto["sameModels"]): readonly ProductId[] {
  const ofPhoto = new Set([...shownIds, ...sameModels.map(({ productId }) => productId)]);
  const added = actions.flatMap((action): readonly ProductId[] => {
    if (action.kind === "add") return [action.identification.productId];
    // A choice between products stands for the photo by one of them: the pending holds them all.
    if (action.kind === "draft_pending") return action.draft.subject.kind === "variant" ? [action.draft.subject.productId] : action.draft.subject.candidates.filter((id) => ofPhoto.has(id)).slice(0, 1);
    return action.kind === "advance_pending" ? [action.request.productId] : [];
  });
  const used = added.filter((productId) => ofPhoto.has(productId));
  return used.length ? [...new Set(used)] : shownIds;
}

/** The requests beyond `maxReaderActions` are cut; the message reports `too_many_actions` for them, urgent like any invalid action. */
const tooManyActions = (overflow: RequestRef | null): readonly CheckedAction[] => overflow === null ? [] : [{ request: overflow,
  action: { kind: "report", outcome: { kind: "invalid_action", orderId: null, reason: "too_many_actions" } },
  signals: { quotesComplete: true, targetNamed: "named", variantChangeVerb: "not_applicable", candidates: "single" }, doubt: null, urgent: { problem: "invalid_action", question: null }, blocked: null }];

const nonEmpty = (actions: readonly ResolvedChatAction[], fallback: ResolvedChatAction): readonly [ResolvedChatAction, ...ResolvedChatAction[]] => {
  const [first, ...rest] = actions;
  return first ? [first, ...rest] : [fallback];
};

type IdentifiedProduct = ShownProduct;

/** The product a photo shows, or why it shows none. */
function productsOf(identified: ImageIdentification): readonly IdentifiedProduct[] | "not_product" | "not_found" {
  if (identified.kind === "not_product") return "not_product";
  if (identified.kind === "not_found" || identified.kind === "between") return "not_found";
  return [{ productId: identified.productId, preselectedVariantId: null, identification: { method: "visual", productId: identified.productId, confidence: identified.confidence } }];
}

/** The tokens and dollars of the cascade's model calls; cost stays null when no call reported one. */
function photoCost(identified: ImageIdentification): Pick<TracePhoto, "usage" | "costUsd"> {
  const calls = [...("reading" in identified && identified.reading ? identified.reading.calls : []), ...("paymentCall" in identified && identified.paymentCall ? [identified.paymentCall] : [])];
  if (calls.length === 0) return { usage: null, costUsd: null };
  const usage = calls.reduce((sum, { usage: call }) => ({ ...sum, inputTokens: sum.inputTokens + (call?.inputTokens ?? 0), outputTokens: sum.outputTokens + (call?.outputTokens ?? 0) }),
    { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 });
  const priced = calls.flatMap(({ costUsd }) => costUsd ?? []);
  return { usage, costUsd: priced.length ? priced.reduce((sum, cost) => sum + cost, 0) : null };
}

function photoTrace(identified: ImageIdentification, products: readonly IdentifiedProduct[] | "not_product" | "not_found", durationMs: number): TracePhoto {
  const method = identified.kind === "found" ? identified.method : identified.kind === "between" ? "visual" : "none";
  const only = Array.isArray(products) && products.length === 1 ? products[0]! : null;
  const result = identified.kind === "between" ? "several" : products === "not_found" ? "not_found" : products === "not_product" ? "not_product" : Array.isArray(products) && products.length > 1 ? "several" : "matched";
  return { method, result, productId: only?.productId ?? null,
    confidence: only?.identification.confidence ?? null, ...photoCost(identified), durationMs };
}

const noVocabulary: TagVocabulary = { entries: [], timedOut: false };

/** The store's tags for the cascade and the caption's reading; a failed read leaves them empty, like a timeout. */
async function readVocabulary(message: ChatSourceMessage, deps: ApplyChatMessageDependencies): Promise<TagVocabulary> {
  const ids = { event: "reader_tag_vocabulary_unavailable", companyId: message.companyId, messageId: message.id };
  try {
    const read = await deps.findTagVocabulary();
    if (read.success) return read.data;
    log.warn({ ...ids, errorCode: read.error.code }, ids.event);
  } catch (cause) {
    // A rejection must not fail the photo: the search only loses the tags.
    log.warn({ ...ids, err: cause }, ids.event);
  }
  return noVocabulary;
}

/** Products other chats added by photo lately; a failed read only costs the recent-photo signal. */
async function readRecentProducts(message: ChatSourceMessage, deps: ApplyChatMessageDependencies): Promise<readonly ProductId[]> {
  const since = new Date(deps.clock().getTime() - deps.limits.recentPhotoMinutes * 60_000);
  const read = await deps.findRecentPhotoProducts(message.chatId, since);
  if (read.success) return read.data;
  log.warn({ event: "reader_recent_photo_products_unavailable", companyId: message.companyId, messageId: message.id, errorCode: read.error.code }, "reader_recent_photo_products_unavailable");
  return [];
}

async function applyPhoto(message: ChatSourceMessage, imageId: ImageId, state: ChatState, deps: ApplyChatMessageDependencies, signal: AbortSignal, startedAt: Date,
  reply: ReplyReadingContext | null): Promise<Result<Staged, RunFailure>> {
  const caption = hasReadableText(message.caption) && deps.stages ? message.caption : null;
  const readable = caption !== null && caption.length <= deps.limits.maxReaderTextChars;
  // The photo is searched first and the reading starts when the search has finished. Only the search needs the loads above, so they run together.
  const cascadeStarted = performance.now();
  const [context, image, vocabulary, recentProductIds] = await Promise.all([
    deps.loadReadingContext(readingMessageOf(message), state.target, state.pendings, state.memory.lastIncomingPhoto, state.closing, reply),
    deps.readImage(imageId, signal), readVocabulary(message, deps), readRecentProducts(message, deps),
  ]);
  if (!context.success) return context;
  if (!image.success) return image;
  const readingContext = readingContextFor(context.data, state);
  // A capture can come until the order is fully paid.
  const taking = reply?.taking && !isFullyPaid(state.target) ? reply.taking : null;
  const ocrStarted = performance.now();
  const captureRead = taking ? await deps.readCapture(image.data.bytes, signal) : null;
  const ocrMs = Math.round(performance.now() - ocrStarted);
  if (captureRead) {
    // The text says it is a payment: no AI reads the photo, and its caption only goes through the intent stage.
    const plan: Plan = { ...reportPlan({ kind: "no_intent" }, "photo"), capture: captureOf(image.data.bytes, captureRead), captureLook: { by: "text", ocrMs } };
    const silent: Staged = { plan, data: emptyData(startedAt), hasTextMiss: false };
    if (!readable) return ok(silent);
    const started = await runReading(runDependenciesOf(deps), readingContext, [], signal, { vocabulary, intentOnly: true });
    // The capture does not depend on its caption: a caption that cannot be read is left unread, so the payment is never lost to it.
    if (!started.success) return ok({ ...silent, data: { ...silent.data, context: readingContext, records: started.error.records } });
    const { intent } = started.data.primary;
    return ok({ ...silent, data: { ...silent.data, intent, context: readingContext, started: started.data, records: started.data.records } });
  }
  const recentMessages = context.data.input.context.flatMap(({ direction, text }) => text ? [{ from: direction === "incoming" ? "buyer" as const : "seller" as const, text }] : []);
  const identified = await deps.identifyProductsInImage({ image: image.data, caption: readable ? caption : null, recentProductIds, vocabulary, recentMessages,
    ...(reply ? { asksPayment: true as const } : {}), ...(taking ? { paymentAlways: true as const } : {}) }, signal);
  if (!identified.success) return identified;
  if (signal.aborted) return err({ code: "DEADLINE_EXCEEDED", message: "The attempt deadline passed" });
  const products = productsOf(identified.data);
  const photo = photoTrace(identified.data, products, Math.round(performance.now() - cascadeStarted));
  const reading = "reading" in identified.data ? identified.data.reading ?? null : null;
  const photoCase = reading ? { reading, identification: identified.data } : undefined;
  // The names and variants of the products the search named: read once, for the references, the decision and the checks.
  const staged = async (): Promise<Result<Staged, RunFailure>> => {
    if (identified.data.kind === "between") return betweenPlan(identified.data.productIds, deps, startedAt, photo);
    if (identified.data.kind === "not_found" && identified.data.reason === "several_products") return ok({ plan: await missPlan(deps, "several_products"), data: { ...emptyData(startedAt), photo }, hasTextMiss: false });
    // It may show a product the shop lacks, and a short caption cannot tell: it always notifies, whatever the caption reads as.
    const { search } = identified.data;
    const named = search.products.length ? await deps.findProductsForReading(search.products.map(({ productId }) => productId)) : ok([]);
    if (!named.success) return named;
    const messagePhoto: MessagePhoto = { search, products: named.data };
    const answeredByAnother = readable && !!deps.stages && oneSameModelShowsIt(search);
    const read = { message, state, deps, signal, startedAt, context: readingContext, shown: [], photo, vocabulary, messagePhoto };
    if (products === "not_found" && !answeredByAnother) {
      const missed: Staged = { plan: await missPlan(deps, null), data: { ...emptyData(startedAt), photo }, hasTextMiss: false };
      // A store that cannot recognize photos stays silent about the miss, unless the caption may be about buying.
      return readable && deps.stages && !(await catalogRecognizesPhotos(deps)) ? readIntentAlone({ ...read, kind: "photo_product" }, missed, { kind: "not_identified", source: "photo", identification: null, silent: false }) : ok(missed);
    }
    if (products === "not_product") {
      // During a taking, a photo that is neither a product nor a payment may be the capture nobody could read.
      const unknown = taking && identified.data.paymentScreenshot !== "yes";
      const silent: Staged = { plan: reportPlan({ kind: unknown ? "photo_unknown" : "no_intent" }, "photo"), data: { ...emptyData(startedAt), photo }, hasTextMiss: false };
      if (!caption || !deps.stages) return ok(silent);
      if (readable) return readIntentAlone({ ...read, kind: "photo_not_product" }, silent, { kind: "image_with_request" });
    }
    const shown = products === "not_product" || products === "not_found" ? [] : products;
    if (shown.length && (!readable || caption === null)) return fixedPhoto(message, shown, caption !== null && !readable, state, deps, signal, startedAt, photo);
    if (!deps.stages || caption === null) return ok({ plan: reportPlan({ kind: "no_intent" }, "photo"), data: { ...emptyData(startedAt), photo }, hasTextMiss: false });
    return readStaged({ message, state, deps, signal, startedAt, context: readingContext, kind: products === "not_product" ? "photo_not_product" : "photo_product", shown, photo, vocabulary, messagePhoto });
  };
  const result = await staged();
  if (!result.success) return result;
  const { paymentScreenshot } = identified.data;
  const capture = taking && paymentScreenshot === "yes" ? captureOf(image.data.bytes, { amount: null, operationNumber: null, paidAt: null }) : null;
  return ok({ ...result.data, plan: { ...result.data.plan, photoSearch: identified.data.search, ...(paymentScreenshot ? { payment: paymentScreenshot } : {}), ...(capture ? { capture } : {}), ...(taking ? { captureLook: { by: capture ? "ai" as const : null, ocrMs } } : {}) }, ...(photoCase ? { photoCase } : {}) });
}

const captureOf = (bytes: Uint8Array, reading: CaptureReading): PlannedCapture =>
  ({ contentHash: createHash("sha256").update(bytes).digest("hex"), ...reading });

function isFullyPaid(target: ChatOrderTarget): boolean {
  if (target.kind !== "open") return false;
  const standing = paymentStandingOf(target.order);
  return standing.success && standing.data.kind === "confirmed" && standing.data.balance.amount === 0;
}

/** A photo of a product the shop does not show still has an answer when the values it contradicts are those of exactly one certain same model. */
function oneSameModelShowsIt({ result, askedValues, products }: PhotoSearch): boolean {
  const contradicted = askedValues.flatMap(({ inPhoto }, position) => (inPhoto === "no" ? [position] : []));
  if (result !== "not_found" || contradicted.length === 0) return false;
  const showing = products.filter(({ role, confidence, shows }) => role === "same_model" && (confidence ?? 0) >= 0.5 && contradicted.every((position) => shows.includes(position)));
  return showing.length === 1 && (showing[0]!.confidence ?? 0) >= 0.8;
}

const catalogRecognizesPhotos = async (deps: ApplyChatMessageDependencies): Promise<boolean> => {
  const readiness = await deps.catalogSearchReadiness();
  return readiness.success && readiness.data === "ready";
};

/**
 * A photo with a caption that no product of the shop answers: only what the caption is about is read. A possible purchase is reported to the seller;
 * anything else stays as silent as the photo alone, or is stored as another matter.
 */
async function readIntentAlone(read: StagedRead, silent: Staged, purchase: ReportOutcome): Promise<Result<Staged, RunFailure>> {
  const started = await runReading(runDependenciesOf(read.deps), read.context, [], read.signal, { ...read.vocabulary ? { vocabulary: read.vocabulary } : {}, ...read.messagePhoto ? { photo: read.messagePhoto } : {}, intentOnly: true });
  if (!started.success) return readingFailure(read, started.error);
  const { intent } = started.data.primary;
  const data: TraceData = { ...silent.data, intent, context: read.context, started: started.data, records: started.data.records };
  const intentRequests = intent.kind === "requests";
  if (intent.possiblePurchase) return ok({ plan: { ...reportPlan(purchase, "photo"), intentRequests }, data: { ...data, answer: "actions" }, hasTextMiss: false });
  if (intent.kind === "not_sales") return ok({ plan: reportPlan({ kind: "not_sales" }, "photo"), data: { ...data, answer: "not_sales" }, hasTextMiss: false });
  return ok({ ...silent, plan: { ...silent.plan, intentRequests }, data });
}

/** A photo that matched nothing is a miss; it stays silent while the catalog cannot recognize photos at all. A screenshot of several products hands the choice to the seller with its own question. */
async function missPlan(deps: ApplyChatMessageDependencies, photoMiss: "several_products" | null): Promise<Plan> {
  const silent = !(await catalogRecognizesPhotos(deps));
  const outcome: ReportOutcome = { kind: "not_identified", source: "photo", identification: null, silent, ...(photoMiss ? { photoMiss } : {}) };
  if (!photoMiss) return reportPlan(outcome, "photo");
  const question: SuggestedQuestion = { language: "es", kind: "photo_which_product" };
  const checked: CheckedAction = { request: "R0" as never, action: { kind: "report", outcome }, signals: singleSignals, doubt: null, urgent: { problem: "not_identified", question }, blocked: null };
  return { ...reportPlan(outcome, "photo"), decide: () => {
    const decided = decideChanges([checked], null, { captionUnread: false });
    return { actions: nonEmpty(decided.actions, { kind: "report", outcome: { kind: "no_intent" } }), decided };
  } };
}

const singleSignals: CheckedAction["signals"] = { quotesComplete: true, targetNamed: "named", variantChangeVerb: "not_applicable", candidates: "single" };

/** A screenshot the cascade could not settle between two to four products: a product pending on all of them, one urgent notice and the which-product question. The caption is not read. */
async function betweenPlan(productIds: readonly ProductId[], deps: ApplyChatMessageDependencies, startedAt: Date, photo: TracePhoto): Promise<Result<Staged, RunFailure>> {
  const read = await deps.findProductsForReading(productIds.slice(0, maxPendingCandidates));
  if (!read.success) return read;
  const known = productIds.flatMap((id) => read.data.find(({ productId }) => productId === id) ?? []);
  if (known.length < 2) return ok({ plan: await missPlan(deps, null), data: { ...emptyData(startedAt), photo }, hasTextMiss: false });
  const candidates = known.map(({ productId }) => productId) as unknown as readonly [ProductId, ProductId, ...ProductId[]];
  const question: SuggestedQuestion = { language: "es", kind: "which_product", products: known.map(({ name }) => name) };
  const checked: CheckedAction = { request: "R0" as never,
    action: { kind: "draft_pending", draft: { subject: { kind: "product", candidates }, known: {}, quantity: 1, price: null, problem: "not_clear", identification: null } },
    signals: { ...singleSignals, candidates: "several" }, doubt: null, urgent: { problem: "not_clear", question }, blocked: null };
  const plan: Plan = { intentRequests: false, kind: "photo", shownProductIds: [], quoteIds: new Map(),
    decide: () => {
      const decided = decideChanges([checked], null, { captionUnread: false });
      // A pending decision carries no question of its own; the notice of the doubt does.
      return { actions: nonEmpty(decided.actions, { kind: "report", outcome: { kind: "no_intent" } }), decided: { ...decided, questions: [question] } };
    } };
  return ok({ plan, data: { ...emptyData(startedAt), photo, actionKinds: ["draft_pending"] }, hasTextMiss: false });
}

/** A text miss the seller should not hear about: no offered products to answer with, so every text would notify. */
const isTextMiss = (action: ResolvedChatAction): boolean => action.kind === "report"
  && (action.outcome.kind === "not_identified" || action.outcome.kind === "not_clear") && !action.outcome.silent;

/** The plan with its text misses marked silent; applied by the transaction on the locked state, like the checks it wraps. */
const withSilentTextMisses = (plan: Plan): Plan => ({ ...plan, decide: (locked) => {
  const { actions, decided } = plan.decide(locked);
  return { actions: actions.map((action) => action.kind === "report" && (action.outcome.kind === "not_identified" || action.outcome.kind === "not_clear")
    ? { ...action, outcome: { ...action.outcome, silent: true } } : action) as [ResolvedChatAction, ...ResolvedChatAction[]], decided };
} });

/** A product photo with no readable caption: the shown products are added with no model call; an unreadable caption marks the add «Con duda». */
async function fixedPhoto(message: ChatSourceMessage, shown: readonly IdentifiedProduct[], captionDoubt: boolean, state: ChatState, deps: ApplyChatMessageDependencies, signal: AbortSignal,
  startedAt: Date, photo: TracePhoto): Promise<Result<Staged, RunFailure>> {
  // Only a product photo with no caption reaches the fixed answer, so no text is searched.
  const legacy = { findMessageCandidates: async () => ok({ productIds: [] as readonly ProductId[], matchCount: 0, durationMs: 0, timedOut: false }), findProductsForReading: deps.findProductsForReading,
    readChatMessage: null, limits: deps.limits };
  const read = await legacyReadingContextOf({ kind: "photo_product", text: null, shown }, { target: state.target, pendings: { ...state.pendings, pendings: recognizedPendings(state.pendings.pendings) } }, legacy);
  if (!read.success) return read;
  const { context } = read.data;
  // A product that left the catalog since it was matched is a miss that still names its identification.
  const present = new Set(context.products.map(({ productId }) => productId));
  const missing = shown.filter(({ productId }) => !present.has(productId))
    .map((entry): ResolvedChatAction => ({ kind: "report", outcome: { kind: "not_identified", source: "photo", identification: entry.identification, silent: false } }));
  const shownIds = shown.map(({ productId }) => productId);
  if (missing.length === shown.length) return ok({ plan: { ...reportPlan((missing[0] as Extract<ResolvedChatAction, { kind: "report" }>).outcome, "photo"), shownProductIds: shownIds }, data: { ...emptyData(startedAt, "fixed"), photo }, hasTextMiss: false });
  const answered = await legacyAnswerFor({ ...context, text: null }, legacy, { companyId: message.companyId, messageId: message.id }, signal,
    { candidateMs: null, candidateMatchCount: null, candidatesTimedOut: false });
  if (!answered.success) return answered;
  const resolved = checkReaderAnswer(answered.data.answer, context as ChatReadingContext, { captionDoubt });
  const checked = [...missing, ...resolved].map((action): CheckedAction => ({ request: "R0" as never, action,
    signals: { quotesComplete: true, targetNamed: "named", variantChangeVerb: "not_applicable", candidates: "single" }, doubt: null, urgent: null, blocked: null }));
  const plan: Plan = { intentRequests: false, kind: "photo", shownProductIds: shownIds, quoteIds: new Map(),
    decide: () => {
      const decided = decideChanges(checked, null, { captionUnread: captionDoubt });
      return { actions: nonEmpty(decided.actions, { kind: "report", outcome: { kind: "no_intent" } }), decided };
    } };
  return ok({ plan, data: { ...emptyData(startedAt, "fixed"), photo, actionKinds: resolved.map(({ kind }) => kind) }, hasTextMiss: false });
}

/** The change rows of the message, with `seq` after the order's highest, the decision of each line, its quote and the earlier changes it supersedes. */
async function diffChanges(orderId: OrderId, messageId: ChatMessageId, items: Readonly<{ before: readonly OrderItem[]; after: readonly OrderItem[] }>,
  pendings: Readonly<{ before: readonly StoredChatPending[]; after: readonly StoredChatPending[] }>, at: Date, decisionOf: (variantId: OrderItem["variantId"]) => OrderItemChange["decision"],
  quoteOf: (variantId: OrderItem["variantId"]) => QuoteId | null, deps: ApplyChatMessageDependencies): Promise<Result<MessageChanges, PersistenceError | InvalidStoredData>> {
  const linesChanged = items.before.length !== items.after.length || items.after.some((line, index) => !isDeepStrictEqual(line, items.before[index]));
  const unverdicted = linesChanged ? await deps.findUnverdictedChanges(orderId) : ok<UnverdictedChanges>({ open: [], lastSeq: 0 });
  if (!unverdicted.success) return unverdicted;
  const diffed = diffMessageChanges({ orderId, messageId, before: items.before, after: items.after, decision: decisionOf,
    openChanges: unverdicted.data.open, pendingsBefore: pendings.before, pendingsAfter: pendings.after, newChangeId: deps.newChangeId, at, nextSeq: (unverdicted.data.lastSeq + 1) as ChangeSeq });
  return ok({ ...diffed, changes: diffed.changes.map((change) => ({ ...change, quoteId: quoteOf((change.after ?? change.before)!.variantId) })) });
}

/** True when a pending attached to the order is new or differs from what it was before the message. */
function pointsChanged(before: readonly StoredChatPending[], after: readonly StoredChatPending[], orderId: OrderId): boolean {
  const previous = new Map(before.map((pending) => [pending.id, pending]));
  return after.some((pending) => pending.order?.orderId === orderId && !isDeepStrictEqual(pending, previous.get(pending.id)));
}

/**
 * The mark each item created from a doubtful pending carries, by variant: the pending's unacknowledged doubt, for every completion of this message,
 * full or partial (a partial completion leaves the remainder under the same pending id, so the pending outliving the message proves nothing).
 */
function completionMarks(decided: DecidedChanges | null, alive: readonly StoredChatPending[], now: Date): ReadonlyMap<OrderItem["variantId"], DoubtReason> {
  const marks = new Map<OrderItem["variantId"], DoubtReason>();
  for (const { checked, decision } of decided?.decided ?? []) {
    const { action } = checked;
    if (action.kind !== "advance_pending" || !action.request.product) continue;
    const before = alive.find(({ id }) => id === action.request.pendingId);
    if (!before) continue;
    // A doubt another request of this message left on the pending counts: the pending ends here, so pendingsAfter never keeps it.
    const doubt = decision.kind === "doubtful" ? undefined : decided?.pendingDoubts.get(before.id);
    const pending = doubt ? withDecisionOnPending(before, doubt, now) : before;
    const resolution = resolveVariant(action.request.product, pending.known, action.request.values);
    if (resolution.kind !== "resolved" || marks.has(resolution.item.variantId)) continue;
    const inherited = inheritedMark(pending, { quantity: action.request.quantity, values: action.request.values });
    // The completion's own doubt marks its item, except the values-alone one, which never hides an earlier doubt of the pending.
    const mark = decision.kind !== "doubtful" ? inherited : decision.reason.kind === "added_by_reference" && inherited ? inherited : decision.reason;
    if (mark) marks.set(resolution.item.variantId, mark);
  }
  return marks;
}

/** The answered products whose life ended are deleted, decided as if they had no mark. */
async function dropEndedAnswered(chatId: ChatId, target: ChatOrderTarget, closing: OrderClosing, now: Date, deps: ApplyChatMessageDependencies): Promise<Result<null, PersistenceError | InvalidStoredData>> {
  const answered = await deps.findAnsweredUnrecognizedForUpdate(chatId);
  if (!answered.success) return answered;
  if (answered.data.length === 0) return ok(null);
  const set: ChatPendings = { pendings: answered.data, readyRemembered: false };
  const openedSince = await readOpenedSince(set, chatId, deps);
  if (!openedSince.success) return openedSince;
  const facts = await readPendingLifeFacts(set.pendings, target, openedSince.data, closing, deps.findDocumentClosedOrderIds);
  if (!facts.success) return facts;
  const { ended } = pendingLife(set, facts.data, now, deps.limits.pendingTtlMs);
  return ended.length > 0 ? deps.deleteUnrecognizedPendings(chatId, ended.map(({ id }) => id)) : ok(null);
}

/** The asked product a new one of this message would replace: the last asked one, once the seller has written to the buyer after asking. */
async function findReplaceable(message: ChatSourceMessage, alive: readonly ChatPending[], deps: ApplyChatMessageDependencies): Promise<Result<ChatPending | null, PersistenceError | InvalidStoredData>> {
  const asked = alive.flatMap((pending) => (pending.subject.kind === "unrecognized" && pending.subject.asked ? [{ pending, at: pending.subject.asked.at }] : []));
  const [latest] = asked.sort((a, b) => b.at.getTime() - a.at.getTime());
  if (!latest) return ok(null);
  const written = await deps.hasOutgoingMessageBetween(message.chatId, latest.at, message.receivedAt);
  return written.success ? ok(written.data ? latest.pending : null) : written;
}

/** Whether the text only answers a choice the seller made; the choices and their products are read only when there are live ones. */
async function findLateAnswer(message: ChatSourceMessage, target: ChatOrderTarget, alive: readonly ChatPending[], decided: readonly ResolvedChatAction[], now: Date,
  deps: ApplyChatMessageDependencies): Promise<Result<LateAnswer, PersistenceError | InvalidStoredData>> {
  const none: LateAnswer = { kind: "none" };
  if (message.imageId || !message.text) return ok(none);
  const openOrderId = target.kind === "open" ? target.order.id : null;
  const found = await deps.findLiveResolutions(message.chatId, openOrderId, new Date(now.getTime() - deps.limits.pendingTtlMs));
  if (!found.success) return found;
  const live = found.data.filter((resolution) => isLiveResolution(resolution, openOrderId, now, deps.limits.pendingTtlMs));
  if (live.length === 0) return ok(none);
  const products = await deps.findProductsForReading(productsOfResolutions(live));
  if (!products.success) return products;
  const items = target.kind === "open" ? target.order.items.map(({ variantId, variantAttributes }) => ({ variantId, variantAttributes, productId: target.productIds.get(variantId) ?? null })) : [];
  return ok(lateAnswerOf(message.text, live, new Map(products.data.map((product) => [product.productId, product])), alive, items, decided));
}

/** A late answer changes nothing: a size or color notifies unless the order already has it, and a repeated request is taken in silence. */
const lateActions = (answer: Exclude<LateAnswer, { kind: "none" }>): Decision =>
  ({ actions: [{ kind: "report", outcome: { kind: answer.kind === "value_only" && !answer.satisfied ? "variant_only" : "no_intent" } }], decided: null });

async function applyInTransaction(message: ChatSourceMessage, plan: Plan, /** Set when the message leaves a turn. */ turn: Turn | null,
  /** What the reading heard besides the order: whether the buyer has theirs (null when not asked) and whether they ask for a business document. */
  { reception, invoiceAsked }: Readonly<{ reception: ReceptionReading | null; invoiceAsked: boolean }>, deps: ApplyChatMessageDependencies): Promise<Result<Applied, RunError>> {
  const locked = await deps.lockContact(message.contactId);
  if (!locked.success) return locked;
  const again = await deps.findOutcome(message.id);
  if (!again.success) return again;
  if (again.data) return err({ code: "MESSAGE_ALREADY_PROCESSED", message: "Message already processed" });
  if (invoiceAsked) {
    const held = await deps.lockInvoiceRequestOrders(message.chatId);
    if (!held.success) return held;
  }
  const closing = await deps.findOrderClosing();
  if (!closing.success) return closing;
  // Before the target is chosen: an order the buyer has just confirmed is no longer open for what else the message asks.
  const received = reception ? await applyReception({ companyId: message.companyId, chatId: message.chatId, contactId: message.contactId, messageId: message.id,
    reception, now: deps.clock(), recentDays: deps.limits.receptionRecentDays }, deps.reception) : null;
  if (received && !received.success) return received;
  const target = await deps.findChatOrderTargetForUpdate(message.chatId, closing.data);
  if (!target.success) return target;
  const stored = await deps.findChatPendingsForUpdate(message.chatId);
  if (!stored.success) return stored;
  const memory = await deps.findChatMemory(message.chatId);
  if (!memory.success) return memory;
  const openedSince = await readOpenedSince(stored.data, message.chatId, deps);
  if (!openedSince.success) return openedSince;
  const now = deps.clock();
  const facts = await readPendingLifeFacts(stored.data.pendings, target.data, openedSince.data, closing.data, deps.findDocumentClosedOrderIds);
  if (!facts.success) return facts;
  const life = pendingLife(stored.data, facts.data, now, deps.limits.pendingTtlMs);
  const committedOrder = target.data.kind === "open" && acceptsOnlyAdditions(target.data.order) ? target.data.order : null;
  const dropped = await dropEndedAnswered(message.chatId, target.data, closing.data, now, deps);
  if (!dropped.success) return dropped;
  const alive: ChatPendings = { ...stored.data, pendings: life.alive };
  const aliveRecognized = recognizedPendings(alive.pendings);
  const planned = plan.decide({ target: target.data, alive: aliveRecognized, memory: memory.data });
  const late = await findLateAnswer(message, target.data, aliveRecognized, planned.actions, now, deps);
  if (!late.success) return late;
  const doubtTold = received?.data.outcome?.kind === "delivery_doubt" && received.data.outcome.told && received.data.outcome.reason !== "short_stock";
  // A message nobody could tell the meaning of is one doubt, not two: when the seller is told of its delivery, that notice says it and opens the same message. The one of missing stock opens the order instead, so there the message keeps its own doubt.
  const read = plan.unsure && doubtTold ? { ...planned, actions: [{ kind: "report", outcome: { kind: "no_intent" } }] as const } : planned;
  const { actions, decided } = late.data.kind === "none" ? read : lateActions(late.data);
  const replaceable = await findReplaceable(message, alive.pendings, deps);
  if (!replaceable.success) return replaceable;
  const customer = needsNewChatOrder(target.data, alive, actions, deps.limits) ? await deps.ensureCustomerForContact(message.contactId) : null;
  if (customer && !customer.success) return customer;
  const branchId = customer ? await deps.mainBranchId() : ok(unusedBranch);
  if (!branchId.success) return branchId;
  const number = customer ? await deps.allocateNumber() : ok(unusedNumber);
  if (!number.success) return number;
  const pricing = await readPricing(changeTargetsOf(actions), deps);
  if (!pricing.success) return pricing;
  const actionsApplied = applyChatActions(target.data, alive, actions, { newOrderId: deps.newOrderId, newItemId: deps.newItemId, newPendingId: deps.newPendingId }, now, deps.limits,
    { number: number.data, companyId: message.companyId, branchId: branchId.data, sellerId: message.uploadedByUserId, chatId: message.chatId, contactId: message.contactId, messageId: message.id, buyer: customer?.data.buyer ?? { kind: "none" } }, pricing.data, { photoMessage: Boolean(message.imageId), replaceable: replaceable.data }, life.held);
  if (!actionsApplied.success) return actionsApplied;
  const written = await writeChatOrder(target.data, actionsApplied.data, pricing.data, deps);
  if (!written.success) return written;
  const { applied, removed, repricedLines } = written.data;
  const { createdOrder, changes } = applied;
  // A doubtful change to a pending leaves its doubt and an unacknowledged «Por resolver» point on it.
  const livePendings: ChatPendings = { ...applied.pendings, pendings: applied.pendings.pendings.map((pending) => {
    const doubt = decided?.pendingDoubts.get(pending.id);
    return doubt && isRecognized(pending) ? withDecisionOnPending(pending, doubt, now) : pending;
  }) };
  const recognizedAfter = recognizedPendings(livePendings.pendings);
  // Every save keeps the pendings a document holds; past the limit the oldest of them end.
  const kept = keepHeld(livePendings.pendings, life.held);
  const pendingsAfter: ChatPendings = { ...livePendings, pendings: kept.pendings };
  const marks = completionMarks(decided, aliveRecognized, now);
  // Pendings that ended with their order or by age are recorded first, silently.
  const ended = life.ended.map(({ id, reason }): ChatMessageOutcome => ({ kind: "pending_ended", pendingId: id, reason }));
  const changedOrder = target.data.kind === "open" && hasChanges(changes) && applied.target.kind === "open" ? applied.target.order : null;
  const openOrder = createdOrder ?? (applied.target.kind === "open" ? applied.target.order : null);
  const openOrderId = openOrder?.id ?? null;
  // A message that only creates or changes a «Por resolver» point of the open order still belongs to that order: it is recorded and can arm «Pedido #N cambió».
  const pointChanged = openOrderId !== null && pointsChanged(aliveRecognized, recognizedAfter, openOrderId);
  const orderId = createdOrder?.id ?? changedOrder?.id ?? (pointChanged ? openOrderId : null);
  let rows: MessageChanges | null = null;
  const heard = received?.data.outcome ? [received.data.outcome] : [];
  const outcomes: ChatMessageOutcome[] = [...heard, ...ended, ...applied.outcomes, ...kept.ended.map((pendingId): ChatMessageOutcome => ({ kind: "pending_ended", pendingId, reason: "limit" }))];
  if (orderId) {
    const items = { before: target.data.kind === "open" ? target.data.order.items : [], after: openOrder?.items ?? [] };
    const quoteOf = (variantId: OrderItem["variantId"]) => {
      const owner = decided?.decided.find(({ checked }) => decided.doubtful.has(variantId) && checked.action.kind !== "report" && variantsTouch(checked.action, variantId))
        ?? decided?.decided.find(({ checked }) => variantsTouch(checked.action, variantId));
      return owner ? plan.quoteIds.get(owner.checked.request) ?? null : null;
    };
    const uncovered = discountDoubtVariant(items.before, items.after, removed);
    const decisionOf = (variantId: OrderItem["variantId"]): OrderItemChange["decision"] => {
      // The removed discounts are the reason of the row that caused it, in place of any other.
      if (variantId === uncovered) return { kind: "doubtful", reason: { kind: "discounts_removed" } };
      const mark = marks.get(variantId);
      return decided?.doubtful.get(variantId) ?? (mark ? { kind: "doubtful", reason: mark } : { kind: "applied" });
    };
    const diffed = await diffChanges(orderId, message.id, items, { before: aliveRecognized, after: recognizedAfter }, now, decisionOf, quoteOf, deps);
    if (!diffed.success) return diffed;
    rows = { ...diffed.data, discountsBefore: removed };
    // Any change after the seller took the link arms «Pedido #N cambió»: an applied one, a «Con duda» mark or a new or changed «Por resolver»
    // point. On a confirmed or paid order only a changed line does: a point alone does not say that the order changed. A new order has no history.
    const before = target.data.kind === "open" ? target.data.order : null;
    if (before && (committedOrder ? changedOrder !== null : rows.changes.length > 0 || pointChanged)) {
      const facts = await deps.findChangeNoticeFacts(orderId);
      if (!facts.success) return facts;
      if (isChangeNoticeArmed(before, facts.data)) outcomes.push({ kind: "changed_after_link", orderId, ...(committedOrder ? { afterCommitment: true as const } : {}) });
    }
  }
  if (decided && decided.questions.length > 0) outcomes.push({ kind: "questions", questions: decided.questions });
  const [first, ...rest] = outcomes;
  if (!first) return err({ code: "INVALID_ORDER", message: "A message needs at least one outcome" });
  let finalOutcomes: ChatMessageOutcomes = [first, ...rest];
  // With a turn the link cycle closes when the notice is decided, not here.
  const linkNotice = !turn && closesLinkCycle(chooseSellerNotice(finalOutcomes));
  const saved = await saveChatOrder({ createdOrder: customer?.success ? createdOrder : null, changedOrder, changes,
    link: customer?.success ? { chatId: message.chatId, customerId: customer.data.customerId } : null }, deps);
  if (!saved.success) return saved;
  // After the order of the message is saved, so that it is among the open ones.
  if (invoiceAsked) {
    const delivered = received?.data.outcome?.kind === "order_delivered" ? received.data.outcome.orderId : null;
    const noted = await deps.saveInvoiceRequest(message.chatId, delivered, now);
    if (!noted.success) return noted;
  }
  // Also for a stopped taking, which reads nothing of the message: whenever the message leaves an order.
  if (openOrderId && deps.replies) {
    const attached = await deps.replies.attachOrder(message.chatId, openOrderId);
    if (!attached.success) return attached;
    if (createdOrder && attached.data.captureWithoutOrder) finalOutcomes = [...finalOutcomes, { kind: "order_after_capture", orderId: openOrderId }];
  }
  if (plan.capture && turn?.taking) {
    const captured = await recordCapture(message, plan.capture, turn.taking, { openOrder, pendings: recognizedAfter }, deps);
    if (!captured.success) return captured;
    finalOutcomes = replacingNoIntent(finalOutcomes, captured.data);
  }
  // Marked before the pendings are saved, which deletes the unresolved rows that are no longer in the set.
  if (applied.answered) {
    const marked = await deps.markUnrecognizedAnswered(message.chatId, applied.answered, message.id);
    if (!marked.success) return marked;
  }
  const photoAfter = nextLastIncomingPhoto({ kind: plan.kind, previous: memory.data.lastIncomingPhoto, shownProductIds: planned.photoProductIds ?? plan.shownProductIds, applied: { ...applied, pendings: livePendings } });
  const memoryAfter: ChatMemory = { lastIncomingPhoto: photoAfter, lastRequestAt: plan.intentRequests && late.data.kind === "none" ? now : memory.data.lastRequestAt };
  if (!isDeepStrictEqual(pendingsAfter, stored.data) || !isDeepStrictEqual(memoryAfter, memory.data)) {
    const savedPendings = await deps.saveChatPendings(message.chatId, pendingsAfter, memoryAfter);
    if (!savedPendings.success) return savedPendings;
  }
  if (orderId) {
    const recorded = await deps.recordOrderMessage(orderId, message.id, linkNotice);
    if (!recorded.success) return recorded;
    if (rows && (rows.changes.length > 0 || rows.pendingsBefore.length > 0 || rows.pendingsAfter.length > 0)) {
      const savedChanges = await deps.saveMessageChanges(rows);
      if (!savedChanges.success) return savedChanges;
    }
  }
  // What a committed order gained is settled with the message; a failed adjustment of a deducted order rolls it all back.
  if (committedOrder && changedOrder) {
    const settled = await settleEditStock(committedOrder, changedOrder, { items: true, delivery: false }, [], message.uploadedByUserId, deps);
    if (!settled.success) return settled;
  }
  if (late.data.kind === "repeat") {
    const repeated = await deps.markResolutionRepeated(late.data.resolutionId, now);
    if (!repeated.success) return repeated;
  }
  for (const [pendingId, productId] of completedPendingProducts(finalOutcomes, actions)) {
    const resolved = await deps.recordCaseResolution(pendingId, productId);
    if (!resolved.success) return resolved;
  }
  const undecided = turn !== null && !finalOutcomes.some(({ kind }) => captureOutcomes.has(kind));
  const recordedOutcome = await deps.recordOutcome({ messageId: message.id, outcomes: finalOutcomes, createdAt: now, ...(undecided ? { noticeDecision: { kind: "undecided" as const } } : {}) });
  if (!recordedOutcome.success) return recordedOutcome;
  if (turn && deps.replies) {
    const built = await buildReplyReading<RunError>({ said: turn.said, photoAlone: Boolean(message.imageId) && !hasReadableText(message.caption), payment: plan.payment ?? null,
      evidence: plan.evidence ?? null, photoAsked: (plan.photoSearch?.askedValues ?? []).filter(({ inPhoto }) => inPhoto === "no"),
      decided: late.data.kind === "none" ? decided?.decided ?? [] : [], outcomes: finalOutcomes, lines: openOrder?.items ?? [],
      productIds: applied.target.kind === "open" ? applied.target.productIds : new Map(), pendings: aliveRecognized, pendingsAfter: recognizedAfter }, deps);
    if (!built.success) return built;
    const recordedTurn = turn.taking
      ? await deps.replies.recordTaking({ takingId: turn.taking.id, messageId: message.id, chatId: message.chatId, ...takenBy(message, turn), reading: built.data,
        ...(openOrderId === null && pendingsAfter.pendings.length === 0
          ? { due: "keep" as const, keepUntil: new Date(now.getTime() + deps.limits.pendingTtlMs) } : { due: "now" as const }) })
      : await deps.replies.recordTurn({ messageId: message.id, chatId: message.chatId, reading: built.data });
    if (!recordedTurn.success) return recordedTurn;
  }
  // After the outcome: its key already turned a second run of this message into `MESSAGE_ALREADY_PROCESSED`.
  if (plan.photoSearch) {
    const savedSearch = await deps.savePhotoSearch(message.id, plan.photoSearch);
    if (!savedSearch.success) return savedSearch;
  }
  const discountsRemoved = removed && (removed.order || removed.lines.length > 0) ? { orderDiscount: removed.order !== null, lineCount: removed.lines.length } : null;
  return ok({ applied: { orderId, createdOrder: createdOrder !== null, outcomes: finalOutcomes, pendingsBefore: stored.data.pendings.length, pendingsAfter: pendingsAfter.pendings.length, repricedLines, discountsRemoved, unrecognizedId: applied.unrecognizedId, replyTurn: turn !== null, closing: closing.data, additionsOnly: committedOrder !== null,
    lateAnswer: late.data.kind === "none" ? null : { resolutionId: late.data.resolutionId, kind: late.data.kind, noticed: late.data.kind === "value_only" && !late.data.satisfied } },
    decided, commitAt: deps.clock(), reception: received?.data ?? null });
}

type Turn = Readonly<{ said: IntentReading | null; taking: TakingContext | null }>;

/** What the message gave for the order: the words the buyer wrote in it and the row picked in a list. */
function takenBy(message: ChatSourceMessage, { said, taking }: Turn): Readonly<{ data: ReadTakenData | null; chosen: TakingContext["chosen"] }> {
  const words = said?.taking;
  const text = message.text ?? message.caption;
  return { data: words && words !== "unavailable" && text ? takenDataOf(words, [text]) : null, chosen: taking?.chosen ?? null };
}

/** The outcome of a capture takes the place of «nothing asked», which the reading of a capture answers. */
function replacingNoIntent(outcomes: ChatMessageOutcomes, capture: ChatMessageOutcome): ChatMessageOutcomes {
  return [capture, ...outcomes.filter(({ kind }) => kind !== "no_intent")];
}

/** Registers the capture in the order of the taking, with that order locked; without one, keeps that it arrived. */
async function recordCapture(message: ChatSourceMessage, capture: PlannedCapture, taking: TakingContext,
  state: Readonly<{ openOrder: OrderAggregate | null; pendings: readonly StoredChatPending[] }>, deps: ApplyChatMessageDependencies): Promise<Result<ChatMessageOutcome, RunError>> {
  const orderId = taking.orderId ?? state.openOrder?.id ?? null;
  const without = async (cancelled: OrderId | null): Promise<Result<ChatMessageOutcome, RunError>> => {
    if (cancelled === null) {
      const marked = await deps.replies!.markCaptureWithoutOrder(taking.id, deps.clock());
      if (!marked.success) return marked;
    }
    return ok({ kind: "capture_without_order", orderId: cancelled });
  };
  if (orderId === null) return without(null);
  const registered = await deps.registerTakenCapture({ orderId, messageId: message.id, receiptImageId: message.imageId!, capture }, { companyId: message.companyId });
  if (!registered.success) return registered.error.code === "ORDER_CANCELLED" ? without(orderId) : registered;
  if (registered.data.kind === "repeated") return ok({ kind: "payment_repeated", orderId });
  const leftOut = [...new Set(state.pendings.flatMap(({ subject }) => (subject.kind === "variant" ? [subject.productId] : [])))];
  return ok({ kind: "payment_captured", orderId, leftOut, withoutDelivery: !registered.data.order.delivery });
}

function variantsTouch(action: ResolvedChatAction, variantId: OrderItem["variantId"]): boolean {
  switch (action.kind) {
    case "add": return action.item.variantId === variantId;
    case "remove": case "set_quantity": case "increase_quantity": case "lower_quantity": case "set_mentioned_price": return action.target.kind === "variant" && action.target.variantId === variantId;
    case "change_variant": return (action.target.kind === "variant" && action.target.variantId === variantId) || (action.to.kind === "resolved" && action.to.item.variantId === variantId);
    case "set_photo_item_quantity": return action.variantId === variantId;
    default: return false;
  }
}

/** After commit (or after a stage failure, with `decidedAt` null): waits for the shadow at most `min(shadowWaitMs, time left)`, builds and saves the trace and the new masks. A failure never fails the job. */
async function afterCommit(message: ChatSourceMessage, data: TraceData, decided: DecidedChanges | null, decidedAt: Date | null, shadow: Promise<TraceShadow | null> | null,
  deps: ApplyChatMessageDependencies): Promise<ReadingTrace> {
  // The wait holds the chat's queue slot: at most `shadowWaitMs`, and never past the reading budget.
  const endedAt = decidedAt ?? deps.clock();
  const left = Math.max(0, deps.limits.readingBudgetMs - (endedAt.getTime() - data.startedAt.getTime()));
  const waited = shadow ? await awaitShadow(shadow, Math.min(deps.limits.shadowWaitMs, left)) : null;
  const shadowResult = waited?.shadow ?? null;
  const shadowWaitMs = waited ? waited.waitedMs : null;
  const { records } = data;
  const stages = traceStagesOf(records);
  const calls: readonly StageCall[] = stages.map(({ call }) => call);
  const costUsd = [...calls.map(({ costUsd: cost }) => cost), data.photo?.costUsd ?? null].reduce<number | null>((sum, cost) => (cost === null ? sum : (sum ?? 0) + cost), null);
  const queuedMs = Math.max(0, data.startedAt.getTime() - message.receivedAt.getTime());
  try {
    const primary = data.started?.primary;
    const built = deps.buildMessageTrace({ message: { id: message.id, companyId: message.companyId, receivedAt: message.receivedAt, text: message.text, caption: message.caption },
      retentionDays: deps.limits.traceRetentionDays, startedAt: data.startedAt, decidedAt, queuedMs, shadowWaitMs, intent: data.intent, context: data.context, photo: data.photo, records,
      requests: primary?.chain?.requests ?? [], intents: primary?.intents ?? [], decisions: decided?.decided ?? [], shadow: shadowResult });
    const saved = await deps.saveMessageTrace(built.trace, built.masks);
    if (!saved.success) log.warn({ event: "reader_trace_save_failed", companyId: message.companyId, messageId: message.id, errorCode: saved.error.code }, "reader_trace_save_failed");
  } catch (cause) {
    log.warn({ event: "reader_trace_save_failed", companyId: message.companyId, messageId: message.id, errorCode: "TRACE_BUILD_FAILED", err: cause }, "reader_trace_save_failed");
  }
  const decisions = decided?.decided.map(({ decision }) => decision.kind) ?? [];
  return { answer: data.answer, actionKinds: data.actionKinds, stageCalls: calls.length, decisionKinds: decisions, doubtfulCount: decisions.filter((kind) => kind === "doubtful").length,
    urgentCount: decisions.filter((kind) => kind === "urgent").length, confirmingRun: data.confirmingRun, contextMessages: data.context?.contextMessageIds.size ?? 0, queuedMs,
    decidedMs: Math.max(0, endedAt.getTime() - data.startedAt.getTime()), costUsd, photoMs: data.photo?.durationMs ?? null, photoCostUsd: data.photo?.costUsd ?? null, candidateMs: data.started?.primary.catalog.searchMs ?? null,
    candidateMatchCount: data.started?.primary.catalog.matchCount ?? null, candidatesTimedOut: data.started?.primary.catalog.timedOut ?? false };
}
