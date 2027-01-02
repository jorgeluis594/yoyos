import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatAttendance } from "@core/src/features/automatic-replies/application/read-chat-attendance";
import type { ChatAnswerState } from "@core/src/features/inbox/domain/chat-answer-state";
import type { ChatLabel, ConversationItem, MessageCursor, OrderMark, Photo } from "@core/src/features/inbox/domain/conversation";
import type { InboxFailure } from "@core/src/features/inbox/application/resolve-answer-state";

/** Messages of a page of a conversation. */
export const conversationPageSize = 30;

type StoredPhoto = Readonly<{ imageId: string | null; photoState: "pending" | "unavailable" | null }>;

/** An item as it is stored: its photo is not resolved and it has no marks. */
export type ConversationRow =
  | (Extract<ConversationItem, { from: "buyer_unshown" | "yoyos" }>)
  | Readonly<{ from: "buyer" | "store"; id: string; at: Date; text: string | null; photo: StoredPhoto | null }>;

export type InboxChatHead = ChatLabel & Readonly<{ id: string }>;

export type ConversationPage = Readonly<{
  /** Oldest first. */
  items: readonly ConversationItem[];
  /** Null when there is nothing older. */
  nextCursor: MessageCursor | null;
}>;

export type InboxChatView = ConversationPage & Readonly<{
  /** Absent on an older page. */
  head: Readonly<{ chat: InboxChatHead; answer: ChatAnswerState; attendance: ChatAttendance; readUpTo: Date | null }> | null;
}>;

export type ReadInboxChatError = InboxFailure | Readonly<{ code: "CHAT_NOT_FOUND"; message: string }>;

export type ReadInboxChatDependencies = Readonly<{
  /** Null also for a chat of another business. */
  findInboxChat: (chatId: string) => Promise<Result<InboxChatHead | null, InboxFailure>>;
  /** Newest first, at most `limit`, strictly before the cursor. */
  findConversation: (query: Readonly<{ chatId: string; before: MessageCursor | null; limit: number }>) => Promise<Result<readonly ConversationRow[], InboxFailure>>;
  /** The latest reception among all the buyer's messages of the chat, wherever they fall in the conversation. */
  findLatestReception: (chatId: string) => Promise<Result<Date | null, InboxFailure>>;
  /** The address of each stored photo; one that is missing is unavailable. */
  resolvePhotos: (imageIds: readonly string[]) => Promise<Result<ReadonlyMap<string, string>, InboxFailure>>;
  findOrderMarks: (messageIds: readonly string[]) => Promise<Result<ReadonlyMap<string, readonly OrderMark[]>, InboxFailure>>;
  resolveAnswerState: (chatId: string) => Promise<Result<ChatAnswerState, InboxFailure>>;
  readChatAttendance: (chatId: string) => Promise<Result<ChatAttendance, Readonly<{ message: string }>>>;
}>;

export async function readInboxChat(input: Readonly<{ chatId: string; before: MessageCursor | null }>, deps: ReadInboxChatDependencies):
  Promise<Result<InboxChatView, ReadInboxChatError>> {
  const chat = await deps.findInboxChat(input.chatId);
  if (!chat.success) return chat;
  if (!chat.data) return err({ code: "CHAT_NOT_FOUND", message: "Chat not found" });
  // Read before the items, so a message that arrives between the two reads stays unread.
  const readUpTo = input.before ? ok(null) : await deps.findLatestReception(input.chatId);
  if (!readUpTo.success) return readUpTo;
  const page = await readPage(input.chatId, input.before, deps);
  if (!page.success) return page;
  if (input.before) return ok({ ...page.data, head: null });
  const answer = await deps.resolveAnswerState(input.chatId);
  if (!answer.success) return answer;
  const attendance = await deps.readChatAttendance(input.chatId);
  if (!attendance.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: attendance.error.message });
  return ok({ ...page.data, head: { chat: chat.data, answer: answer.data, attendance: attendance.data, readUpTo: readUpTo.data } });
}

async function readPage(chatId: string, before: MessageCursor | null, deps: ReadInboxChatDependencies): Promise<Result<ConversationPage, InboxFailure>> {
  const found = await deps.findConversation({ chatId, before, limit: conversationPageSize + 1 });
  if (!found.success) return found;
  const rows = found.data.slice(0, conversationPageSize);
  const oldest = rows.at(-1);
  const imageIds = rows.flatMap((row) => "photo" in row && row.photo?.imageId ? [row.photo.imageId] : []);
  const urls = await deps.resolvePhotos(imageIds);
  if (!urls.success) return urls;
  const marks = await deps.findOrderMarks(rows.flatMap((row) => row.from === "buyer" ? [row.id] : []));
  if (!marks.success) return marks;
  const items = rows.map((row): ConversationItem => {
    if (row.from === "buyer_unshown" || row.from === "yoyos") return row;
    const photo = row.photo && photoOf(row.photo, urls.data);
    const common = { id: row.id, at: row.at, text: row.text, photo };
    return row.from === "buyer" ? { ...common, from: "buyer", marks: marks.data.get(row.id) ?? [] } : { ...common, from: "store" };
  }).reverse();
  return ok({ items, nextCursor: found.data.length > conversationPageSize && oldest ? { at: oldest.at, id: oldest.id } : null });
}

function photoOf({ imageId, photoState }: StoredPhoto, urls: ReadonlyMap<string, string>): Photo {
  if (photoState === "pending") return { kind: "loading" };
  const url = imageId ? urls.get(imageId) : undefined;
  return url ? { kind: "ready", url } : { kind: "unavailable" };
}
