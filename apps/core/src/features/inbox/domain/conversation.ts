import type { ReplyNotSentReason } from "@core/src/features/automatic-replies/domain/reply-status";
import type { UnshownKind } from "@core/src/features/chats/domain/provider-message";
import type { OrderMarkKind } from "@core/src/features/orders/application/find-chat-orders";

/** Where a page of a conversation ends: the next one holds what is before it. */
export type MessageCursor = Readonly<{ at: Date; id: string }>;

export type Photo = Readonly<{ kind: "ready"; url: string } | { kind: "loading" } | { kind: "unavailable" }>;

export type OrderMark = Readonly<{ kind: OrderMarkKind; orderId: string; number: number }>;

/** What happened to a message of Yoyos that left, may have left or did not. */
export type YoyosStatus =
  | Readonly<{ kind: "sent"; deliveredAt: Date | null; readAt: Date | null }>
  | Readonly<{ kind: "not_sent"; reason: ReplyNotSentReason }>
  | Readonly<{ kind: "in_doubt" }>;

type Item = Readonly<{ id: string; at: Date }>;

export type ConversationItem = Item & Readonly<
  | { from: "buyer"; text: string | null; photo: Photo | null; marks: readonly OrderMark[] }
  | { from: "buyer_unshown"; kind: UnshownKind }
  /** Written in WhatsApp. */
  | { from: "store"; text: string | null; photo: Photo | null }
  | { from: "yoyos"; text: string; status: YoyosStatus }
>;

/** The last message of a row of the list. */
export type LastMessage = Readonly<{
  from: ConversationItem["from"];
  text: string | null;
  photo: boolean;
  /** Only of `buyer_unshown`. */
  kind: UnshownKind | null;
  /** Only of a message that did not leave or is in doubt. */
  state: "not_sent" | "in_doubt" | null;
}>;

/** How a conversation is named: the customer's name, the number, the username and, knowing nothing, the end of the linked identity. */
export type ChatLabel = Readonly<{ name: string | null; phone: string | null; username: string | null; lidSuffix: string | null }>;

export type InboxChatRow = ChatLabel & Readonly<{ id: string; lastActivityAt: Date; unread: number; last: LastMessage | null }>;

/** The order a row of the list shows. */
export type OrderInView = Readonly<{
  number: number;
  state: "payment_review" | "payment_pending" | "payment_partial" | "to_deliver" | "shipped" | "delivered";
}>;
