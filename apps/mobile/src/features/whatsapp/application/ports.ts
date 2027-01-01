import type { TransportError } from "@mobile/shared/application/transport-error";
import type { SendOutcome, WhatsAppClient, WhatsAppError } from "@mobile/modules/whatsapp/types";
import type { Result } from "@shared/result";
import type { CompanyId, CoreMessageId, LinkId, MessageDraft, NativeMessageId, PhoneId, ProtocolMessageId, UserId, WhatsAppAccountId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import type { OrderLinkMessage } from "@mobile/features/whatsapp/domain/order-link";
import type { ChatOrders } from "@mobile/features/whatsapp/domain/chat-orders";
import type { ChatPendings, SeenChanges, UndoRefusal } from "@mobile/features/whatsapp/domain/chat-pendings";
import type { ContactProfile, IdentityMapping } from "@mobile/features/whatsapp/domain/identity";
import type { InboundMessage, UnresolvedInboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import type { SendState } from "@mobile/features/whatsapp/domain/outgoing-message";
import type { Placement, WhatsAppLink } from "@mobile/features/whatsapp/domain/link";
import type { ConversationContact, ConversationSummary, Page, SortCursor, StoredImage, StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import type { RejectCode } from "@mobile/features/whatsapp/domain/sync-policy";

export type StoreError = Readonly<{ code: "LOCAL_STORAGE_FAILED"; message: string }>;

export type { Placement };

/** The write of one drain: everything the inbox batch brought. */
export type InboxBatch = Readonly<{
  messages: readonly InboundMessage[];
  unresolved: readonly UnresolvedInboundMessage[];
  mappings: readonly IdentityMapping[];
  profiles: readonly ContactProfile[];
  deliveries: readonly DeliverySignal[];
}>;

/** A buyer's phone says it has these messages of one chat. */
export type DeliverySignal = Readonly<{ accountId: WhatsAppAccountId; chatId: WhatsAppChatId; whatsappMessageIds: readonly ProtocolMessageId[] }>;

/** A message about to be sent, with the identity every attempt reuses. */
export type OutgoingMessage = Readonly<{
  id: NativeMessageId;
  whatsappMessageId: ProtocolMessageId;
  companyId: CompanyId;
  linkId: LinkId;
  accountId: WhatsAppAccountId;
  chatId: WhatsAppChatId;
  text: string;
  userId: UserId;
}>;

/** The order whose link a message carries. */
export type LinkMessageRecord = Readonly<{ orderId: string; orderNumber: number; url: string }>;

/** A link the seller took that core does not know about yet. `actionId` is the client's idempotency key. */
export type TakenLink = Readonly<{ messageId: NativeMessageId; orderId: string; actionId: string; attempts: number }>;

/** `stored` counts the messages not stored before; `pendingSync` those of them placed under a link (they wait for sync). */
export type SaveBatchOutcome = Readonly<{
  stored: number; duplicates: number; pendingSync: number;
  /** Messages in doubt that a delivery signal settled as sent. */
  settled: number;
  /** Stored history messages that arrived again as new. */
  promoted: number;
}>;

/** An unresolved message is identified by its account, phone and protocol message id. */
export type PendingIdentityKey = Readonly<{ accountId: WhatsAppAccountId; phoneId: PhoneId; whatsappMessageId: ProtocolMessageId }>;
/** The (account, phone) pairs a batch touched; `nextResolvable` looks only at these. */
export type IdentityLookup = Readonly<{ accountId: WhatsAppAccountId; phoneId: PhoneId }>;
export type ResolvableIdentity = Readonly<{ key: PendingIdentityKey; draft: MessageDraft; chatId: WhatsAppChatId; history: boolean }>;
export type ResolvedIdentity = Readonly<{ key: PendingIdentityKey; message: InboundMessage }>;

export type ContactNameUpdate = Readonly<{ accountId: WhatsAppAccountId; chatId: WhatsAppChatId; customerName: string | null }>;

/** The two upload queues: new messages go first, and history one at a time. */
export type MessageKind = "new" | "history";
/** The copy an upload sent. Its result is dropped when the message stopped being history meanwhile. */
export type SentCopy = Pick<StoredMessage, "id" | "history">;

export type MessageStore = Readonly<{
  /**
   * One local transaction: mappings, contact profiles, messages (once by id), pending identities and delivery signals.
   * A history message that arrives as new loses its mark and waits to be sent again; a new one never becomes history.
   * A signal settles a message in doubt as sent and is remembered by one that is being sent.
   */
  saveInboxBatch(batch: InboxBatch, placements: ReadonlyMap<WhatsAppAccountId, Placement>, now: Date): Promise<Result<SaveBatchOutcome, StoreError>>;
  /** Pending identities that have a mapping of the same account and phone: of the given pairs, or of all when `null`. */
  nextResolvable(lookups: readonly IdentityLookup[] | null, limit: number): Promise<Result<readonly ResolvableIdentity[], StoreError>>;
  /** One transaction: stores each resolved message once and deletes the resolved and dropped pending rows. */
  saveResolved(resolved: readonly ResolvedIdentity[], dropped: readonly PendingIdentityKey[], placements: ReadonlyMap<WhatsAppAccountId, Placement>, now: Date): Promise<Result<SaveBatchOutcome, StoreError>>;
  /** New messages only: history never shows the notice about an unidentified message. */
  countPendingIdentities(accountId: WhatsAppAccountId): Promise<Result<number, StoreError>>;
  /** `photosToo` false leaves out the messages whose photo still has to be downloaded from WhatsApp. */
  nextPending(companyId: CompanyId, now: Date, limit: number, kind: MessageKind, photosToo: boolean): Promise<Result<readonly StoredMessage[], StoreError>>;
  /** Earliest `next_attempt_at` among the messages `nextPending` would give in time, or null when there is none. */
  nextRetryAt(companyId: CompanyId, kind: MessageKind, photosToo: boolean): Promise<Result<Date | null, StoreError>>;
  markSynced(sent: SentCopy, coreMessageId: CoreMessageId, at: Date): Promise<Result<void, StoreError>>;
  markRetry(sent: SentCopy, attempts: number, nextAttemptAt: Date): Promise<Result<void, StoreError>>;
  saveCoreImageId(id: NativeMessageId, imageId: string): Promise<Result<void, StoreError>>;
  clearCoreImageId(id: NativeMessageId): Promise<Result<void, StoreError>>;
  markRejected(sent: SentCopy, code: RejectCode, at: Date): Promise<Result<void, StoreError>>;
  listConversations(companyId: CompanyId): Promise<Result<readonly ConversationSummary[], StoreError>>;
  listMessages(companyId: CompanyId, chatId: WhatsAppChatId, page: Page): Promise<Result<readonly StoredMessage[], StoreError>>;
  /** The synced message core knows by this id, or null when the phone no longer has it. */
  findByCoreMessageId(companyId: CompanyId, coreMessageId: CoreMessageId): Promise<Result<StoredMessage | null, StoreError>>;
  /** The chat messages from `from` (inclusive) to the newest by send time, newest first, at most `limit`. */
  listFrom(companyId: CompanyId, chatId: WhatsAppChatId, from: SortCursor, limit: number): Promise<Result<readonly StoredMessage[], StoreError>>;
  /** Account, number, username and customer name of the chat's latest message, or null when the chat has no message. */
  findConversationContact(companyId: CompanyId, chatId: WhatsAppChatId): Promise<Result<ConversationContact | null, StoreError>>;
  /** One local transaction: upserts each name and deletes the ones core reports as null. Contacts not listed are untouched. True when some name changed. */
  saveContactNames(companyId: CompanyId, names: readonly ContactNameUpdate[], at: Date): Promise<Result<boolean, StoreError>>;
  findImage(companyId: CompanyId, id: NativeMessageId): Promise<Result<StoredImage | null, StoreError>>;
  /** Account and link of the chat's latest message in the company, or null when the chat has no message. */
  findChat(companyId: CompanyId, chatId: WhatsAppChatId): Promise<Result<Readonly<{ accountId: WhatsAppAccountId; linkId: LinkId }> | null, StoreError>>;
  findMessage(companyId: CompanyId, id: NativeMessageId): Promise<Result<StoredMessage | null, StoreError>>;
  /**
   * Stores the message as being sent, at the end of its chat, with its `link` when it has one. False, storing nothing,
   * when a message with that order's link is already being sent.
   */
  insertOutgoing(message: OutgoingMessage, now: Date, link?: LinkMessageRecord): Promise<Result<boolean, StoreError>>;
  /**
   * Moves a failed message back to being sent, at the end of its chat. `replacement` is the text and link of one that
   * certainly did not leave. `other_number` when the chat has moved to another number.
   */
  startRetry(
    companyId: CompanyId, id: NativeMessageId, now: Date, replacement?: Readonly<{ text: string; url: string }>,
  ): Promise<Result<"started" | "not_failed" | "other_number", StoreError>>;
  findLinkMessage(companyId: CompanyId, id: NativeMessageId): Promise<Result<LinkMessageRecord | null, StoreError>>;
  /** The order's link messages of the chat and number that are not sent, newest first. */
  listUnsentLinks(
    companyId: CompanyId, chatId: WhatsAppChatId, accountId: WhatsAppAccountId, orderId: string,
  ): Promise<Result<readonly Readonly<{ message: StoredMessage; url: string }>[], StoreError>>;
  /** Taken links of the company due to be recorded. */
  nextTakenLinks(companyId: CompanyId, now: Date, limit: number): Promise<Result<readonly TakenLink[], StoreError>>;
  nextTakenRetryAt(companyId: CompanyId): Promise<Result<Date | null, StoreError>>;
  /** Ends the pending action, unless a newer attempt replaced it meanwhile. */
  closeTakenLink(link: TakenLink, state: "recorded" | "dropped"): Promise<Result<void, StoreError>>;
  retryTakenLink(link: TakenLink, attempts: number, nextAttemptAt: Date): Promise<Result<void, StoreError>>;
  /** Stores how an attempt ended; null when the message is not being sent. */
  finishAttempt(id: NativeMessageId, outcome: SendOutcome): Promise<Result<SendState | null, StoreError>>;
  /**
   * Settles the messages left as being sent that `inFlight` does not name: in doubt, or sent when their delivery signal
   * came. `inFlight` is read inside the transaction. Answers how many there were.
   */
  recoverInterrupted(inFlight: () => readonly NativeMessageId[]): Promise<Result<number, StoreError>>;
}>;

export type LinkStore = Readonly<{
  all(): Promise<Result<readonly WhatsAppLink[], StoreError>>;
  active(): Promise<Result<WhatsAppLink | null, StoreError>>;
  /** Fails while another link is active. */
  start(companyId: CompanyId, userId: UserId, now: Date): Promise<Result<WhatsAppLink, StoreError>>;
  end(id: LinkId, now: Date): Promise<Result<void, StoreError>>;
  /** Keeps the number on the link and, by account, for the chats that outlive it. */
  saveNumber(id: LinkId, accountId: WhatsAppAccountId, phoneNumber: string): Promise<Result<void, StoreError>>;
  markNumberChecked(id: LinkId, now: Date): Promise<Result<void, StoreError>>;
  numberOfAccount(accountId: WhatsAppAccountId): Promise<Result<string | null, StoreError>>;
}>;

/** What a connection says about the linked device of one link; the account and number may be missing. */
export type ConnectedIdentity = Readonly<{ linkId: LinkId; accountId: WhatsAppAccountId | null; phoneNumber: string | null }>;

export type Clock = () => Date;

/** The native client operations the feature needs, supplied by composition so use cases run against fakes. */
export type WhatsAppGateway = Pick<WhatsAppClient,
  "connect" | "disconnect" | "logout" | "readInbox" | "deleteInboxEntries" | "completeMessages" | "downloadImage" | "deleteDownloadedImage" | "addListener"
  | "supportsSending" | "newOutgoingMessage" | "sendText"> & Readonly<{
  initialize(): Promise<Result<void, WhatsAppError | GatewayConfigurationError>>;
}>;

export type GatewayConfigurationError = Readonly<{ code: "INVALID_WHATSAPP_RECOVERY_BUFFER_MIB"; message: string }>;

export type Session = Readonly<{ companyId: CompanyId; userId: UserId; generation: number }>;

export type RegistrationOutcome = Readonly<{ status: "stored" | "duplicate"; messageId: CoreMessageId }>;
/**
 * INVALID_MESSAGE: the local message does not satisfy the core contract, so no request was made.
 * HISTORY_REFUSED: core has the feature off or does not know the history mark.
 */
export type MessageApiError = TransportError | Readonly<{ code: "INVALID_MESSAGE" | "HISTORY_REFUSED"; message: string }>;
export type MessageApi = Readonly<{
  register(message: InboundMessage & Pick<StoredMessage, "coreImageId"> & Partial<Pick<StoredMessage, "contact" | "sentByUserId">>): Promise<Result<RegistrationOutcome, MessageApiError>>;
}>;

/** The customer name of a contact core knows; null when its customer has no name. */
export type ContactName = Readonly<{ accountId: string; chatId: string; customerName: string | null }>;
export type ContactNamesApi = Readonly<{
  /** Core accepts 1 to 500 contacts per call and leaves out the ones it does not know. */
  findContactNames(contacts: readonly Readonly<{ accountId: string; chatId: string }>[]): Promise<Result<readonly ContactName[], TransportError>>;
}>;
export type ChatOrdersApi = Readonly<{
  /** Core accepts 1 to 100 ids of one chat per call. */
  findChatOrders(messageIds: readonly string[]): Promise<Result<ChatOrders, TransportError>>;
}>;

export type PendingsApiError = Readonly<{
  /** A code of the pendings endpoints, or how the request itself failed. */
  code: string; message: string;
  orderNumber?: number; reason?: UndoRefusal; variantId?: string;
}>;

export type ChatPendingsApi = Readonly<{
  /** Core accepts 1 to 100 ids of one chat per call. */
  read(messageIds: readonly string[]): Promise<Result<ChatPendings, TransportError>>;
  add(input: Readonly<{ messageId: string; pendingId: string; resolutionId: string; revision: string; variantId: string; quantity: number; seen: SeenChanges | null }>): Promise<Result<void, PendingsApiError>>;
  decline(input: Readonly<{ messageId: string; pendingId: string; resolutionId: string; revision: string }>): Promise<Result<void, PendingsApiError>>;
  ask(input: Readonly<{ messageId: string; pendingId: string; askId: string; revision: string; productId: string | null }>): Promise<Result<Readonly<{ question: string }>, PendingsApiError>>;
  undo(resolutionId: string): Promise<Result<void, PendingsApiError>>;
}>;

/** What sending an order's link needs from core, supplied by composition from the orders feature. */
export type OrderLinkGateway = Readonly<{
  loadLinkMessage(orderId: string): Promise<Result<OrderLinkMessage, TransportError>>;
  recordTakenLink(orderId: string, input: Readonly<{ id: string; action: "send" }>): Promise<Result<void, TransportError>>;
}>;
