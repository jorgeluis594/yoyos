import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { chatSearch, type ChatSearch } from "@core/src/features/inbox/domain/chat-search";
import type { InboxChatRow, OrderInView } from "@core/src/features/inbox/domain/conversation";
import { freeMessagesLine, type FreeMessagesLine } from "@core/src/features/inbox/domain/free-messages-line";
import type { AnswerConnection } from "@core/src/features/inbox/domain/chat-answer-state";
import type { InboxFailure } from "@core/src/features/inbox/application/resolve-answer-state";

export type ListInboxChatsInput = Readonly<{
  /** How many chats to return, so every loaded row stays live. */
  limit: number;
  search: string | null;
  filter: "all" | "unread";
  /** The open chat, which stays in «unread» after it is read. */
  keep: string | null;
}>;

export type InboxChatsQuery = Readonly<{ limit: number; search: ChatSearch | null; unreadOnly: boolean; keep: string | null }>;

/** `connected` or `linked` numbers bring messages; `none` and `disconnected` do not. */
export type NumberState = "connected" | "linked" | "disconnected" | "none" | "unknown";

export type InboxChat = InboxChatRow & Readonly<{ order?: OrderInView | null }>;

export type InboxChats = Readonly<{
  chats: readonly InboxChat[];
  hasMore: boolean;
  /** Of the whole business, not of the search. */
  unreadChats: number;
  freeMessages: FreeMessagesLine | null;
  numberState: NumberState;
}>;

export type ListInboxChatsDependencies = Readonly<{
  /** Chats with activity, newest first, and whether more match. */
  findInboxChats: (query: InboxChatsQuery) => Promise<Result<Readonly<{ chats: readonly InboxChatRow[]; hasMore: boolean }>, InboxFailure>>;
  countUnreadChats: () => Promise<Result<number, InboxFailure>>;
  /** Null when the person may not see orders. */
  findOrdersInView: ((chatIds: readonly string[]) => Promise<Result<ReadonlyMap<string, OrderInView>, InboxFailure>>) | null;
  /** Null without a connected number. */
  readMessageCount: () => Promise<Result<Readonly<{ sent: number; stopped: boolean }> | null, Readonly<{ message: string }>>>;
  readConnection: () => Promise<Result<AnswerConnection, Readonly<{ message: string }>>>;
  hasLinkedNumber: () => Promise<Result<boolean, InboxFailure>>;
  /** The messages the provider gives for free each month. */
  freeMessagesPerMonth: number;
}>;

export async function listInboxChats(input: ListInboxChatsInput, deps: ListInboxChatsDependencies): Promise<Result<InboxChats, InboxFailure>> {
  const page = await deps.findInboxChats({ limit: input.limit, search: chatSearch(input.search), unreadOnly: input.filter === "unread", keep: input.keep });
  if (!page.success) return page;
  const unreadChats = await deps.countUnreadChats();
  if (!unreadChats.success) return unreadChats;
  let chats: readonly InboxChat[] = page.data.chats;
  if (deps.findOrdersInView) {
    const orders = await deps.findOrdersInView(page.data.chats.map((chat) => chat.id));
    if (!orders.success) return orders;
    chats = page.data.chats.map((chat) => ({ ...chat, order: orders.data.get(chat.id) ?? null }));
  }
  const connection = await deps.readConnection();
  const linked = await deps.hasLinkedNumber();
  if (!linked.success) return linked;
  // A count that cannot be read shows no line and does not fail the list.
  const count = await deps.readMessageCount();
  return ok({ chats, hasMore: page.data.hasMore, unreadChats: unreadChats.data, freeMessages: freeMessagesLine(count.success ? count.data : null, deps.freeMessagesPerMonth),
    numberState: numberState(connection.success ? connection.data : null, linked.data) });
}

function numberState(connection: AnswerConnection | null, linked: boolean): NumberState {
  if (connection?.kind === "connected") return "connected";
  if (linked) return "linked";
  if (!connection) return "unknown";
  return connection.kind === "disconnected" ? "disconnected" : "none";
}
