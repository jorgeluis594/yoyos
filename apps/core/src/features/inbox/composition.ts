import { err, ok } from "@shared/functional";
import { readChatAttendance } from "@core/src/features/automatic-replies/composition";
import { findLastBuyerMessage, markChatRead } from "@core/src/features/chats/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { findLatestReception } from "@core/src/features/chats/infrastructure/chat-activity-repository";
import { chatNumberOf, hasLinkedNumber } from "@core/src/features/contacts";
import { listInboxChats, type ListInboxChatsInput } from "@core/src/features/inbox/application/list-inbox-chats";
import { readInboxChat } from "@core/src/features/inbox/application/read-inbox-chat";
import { resolveAnswerState, type ResolveAnswerStateDependencies } from "@core/src/features/inbox/application/resolve-answer-state";
import type { MessageCursor, OrderInView, OrderMark } from "@core/src/features/inbox/domain/conversation";
import { countUnreadChats, findConversation, findInboxChat, findInboxChats } from "@core/src/features/inbox/infrastructure/inbox-read-repository";
import { messagingConnection } from "@core/src/features/messaging-connection/composition";
import { orders } from "@core/src/features/orders/composition";
import { resolvePublicImages } from "@core/src/shared/images";
import type { CompanyId, UserId } from "@shared/identity";

export type InboxAccess = Readonly<{ companyId: CompanyId; userId: UserId; canViewOrders: boolean }>;

const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the inbox" } as const;

/** The order of each row: nothing until the panel of orders brings it. */
const findOrdersInView = async () => ok(new Map<string, OrderInView>());

async function findOrderMarks(messageIds: readonly string[]) {
  const marks = new Map<string, OrderMark[]>();
  if (!messageIds.length) return ok(marks);
  const found = await orders.findChatOrders(messageIds as readonly ChatMessageId[]);
  if (!found.success) return err(unavailable);
  for (const { messageId, kind, orderId, number } of found.data.marks)
    marks.set(messageId, [...marks.get(messageId) ?? [], { kind, orderId, number: Number(number) }]);
  return ok(marks);
}

async function resolvePhotos(imageIds: readonly string[]) {
  const resolved = await resolvePublicImages(imageIds);
  return resolved.success ? ok(new Map(resolved.data.images.map((image) => [image.id, image.url]))) : err(unavailable);
}

const answerDependencies = (access: InboxAccess): ResolveAnswerStateDependencies => ({
  readConnection: () => messagingConnection.read(access),
  chatNumberOf,
  findLastBuyerMessage,
  clock: () => new Date(),
});

/** Every operation needs the company context of the request. */
export const inbox = {
  list: (input: ListInboxChatsInput, access: InboxAccess) => listInboxChats(input, {
    findInboxChats,
    countUnreadChats,
    findOrdersInView: access.canViewOrders ? findOrdersInView : null,
    readMessageCount: () => messagingConnection.messageCount(access.companyId),
    readConnection: () => messagingConnection.read(access),
    hasLinkedNumber,
  }),
  read: (input: Readonly<{ chatId: string; before: MessageCursor | null }>, access: InboxAccess) => readInboxChat(input, {
    findInboxChat,
    findConversation,
    findLatestReception,
    resolvePhotos,
    findOrderMarks,
    resolveAnswerState: (chatId) => resolveAnswerState(chatId, answerDependencies(access)),
    readChatAttendance,
  }),
  markRead: markChatRead,
};

export type Inbox = typeof inbox;
