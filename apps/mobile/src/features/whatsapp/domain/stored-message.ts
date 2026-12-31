import type { CoreMessageId, ImageDownloadReference, LinkId, CompanyId, UserId, NativeMessageId, WhatsAppAccountId, WhatsAppChatId } from "@mobile/features/whatsapp/domain/ids";
import type { InboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import type { ContactData } from "@mobile/features/whatsapp/domain/identity";
import type { SendState } from "@mobile/features/whatsapp/domain/outgoing-message";
import type { RejectCode } from "@mobile/features/whatsapp/domain/sync-policy";

export type SyncState =
  | Readonly<{ state: "pending"; attempts: number; nextAttemptAt: Date }>
  | Readonly<{ state: "synced"; coreMessageId: CoreMessageId; syncedAt: Date }>
  | Readonly<{ state: "rejected"; code: RejectCode; at: Date }>
  | Readonly<{ state: "orphaned" }>;

export type StoredMessage = InboundMessage & Readonly<{
  /** null exactly when the message is orphaned. */
  linkId: LinkId | null;
  companyId: CompanyId | null;
  /** Id of the image already uploaded to core; null for text and for images not uploaded yet. */
  coreImageId: string | null;
  /** Local monotonic arrival order; the ordering base because sentAt can be null. */
  arrivalSeq: number;
  storedAt: Date;
  sync: SyncState;
  /** Received messages and those not sent from Yoyos read as sent. */
  send: SendState;
  /** Who sent it from Yoyos; null for every other message. */
  sentByUserId: UserId | null;
  /**
   * The chat's current number (its latest mapping) and username. Only `nextPending` fills it; every other read leaves
   * both null, because only registration sends it.
   */
  contact: ContactData;
}>;

export type ConversationSummary = Readonly<{
  chatId: WhatsAppChatId;
  /** The account of the conversation's latest message, which is the account core knows the contact by. */
  accountId: WhatsAppAccountId;
  /** Number and username on the phone. */
  contact: ContactData;
  /** The customer name cached on the phone; always null until the names cache exists. */
  customerName: string | null;
  lastMessage: Readonly<{ preview: string | null; type: "text" | "image"; sentAt: Date | null; direction: "incoming" | "outgoing"; send: SendState }>;
  /** Core's id of the latest incoming message it knows, to ask for Yoyos' reply. */
  lastIncomingCoreId?: string | null;
  messageCount: number;
  /** Messages not yet registered in core and still eligible (pending). */
  unsynced: number;
}>;

/** Year 10000 in milliseconds: the send time that sorts a message without a date after every dated one. */
export const undatedSortAt = 253402300800000;

/** A position in the chat by send time; `arrivalSeq` breaks ties and orders the undated messages. */
export type SortCursor = Readonly<{ sortAt: number; arrivalSeq: number }>;

export type Page = Readonly<{ before: SortCursor | null; limit: number }>;

export function sortCursorOf(message: Pick<StoredMessage, "sentAt" | "arrivalSeq">): SortCursor {
  return { sortAt: message.sentAt?.getTime() ?? undatedSortAt, arrivalSeq: message.arrivalSeq };
}

/** Negative when `a` is older than `b` in the chat. */
export function compareCursors(a: SortCursor, b: SortCursor): number {
  return a.sortAt - b.sortAt || a.arrivalSeq - b.arrivalSeq;
}

/** What the chat header shows about the conversation. */
export type ConversationContact = Readonly<{ accountId: WhatsAppAccountId; contact: ContactData; customerName: string | null }>;

export type StoredImage = Readonly<{ messageId: NativeMessageId; reference: ImageDownloadReference }>;
