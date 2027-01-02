import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessagePhotoDue } from "@core/src/features/chats/application/events";
import { activityKind, chatActivity, type ChatActivity } from "@core/src/features/chats/domain/chat-activity";
import type { CopyOutcome, IncomingCopy } from "@core/src/features/chats/domain/message-copy";
import { incomingMessageTime, type Chat, type ChatMessageId, type CompanyId, type RegisterMobileMessageError } from "@core/src/features/chats/domain/mobile-message";
import type { ProviderMessage, ProviderPerson, UnshownKind } from "@core/src/features/chats/domain/provider-message";
import type { StoredOutgoing } from "@core/src/features/chats/domain/reply-copy";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";

export type RegisterProviderMessagesInput = Readonly<{
  /** The store number the person wrote to. */
  storePhone: PhoneNumber;
  person: ProviderPerson;
  history: boolean;
  messages: readonly ProviderMessage[];
}>;

export type RegisterProviderMessagesError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "EVENT_BUS_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** Stores what the provider brought of one person, in the company's context. Used by messaging-connection. */
export type RegisterProviderMessages = (input: RegisterProviderMessagesInput) =>
  Promise<Result<Readonly<{ stored: number; duplicates: number }>, RegisterProviderMessagesError>>;

/** Messages stored per transaction (initial value, adjustable). */
export const providerMessagesPerTransaction = 100;

type Failure = RegisterProviderMessagesError;

type UnshownCopy = Readonly<{ externalMessageId: string; kind: UnshownKind; sentAt: Date; receivedAt: Date }>;
type ShownMessage = ProviderMessage & Readonly<{ content: Exclude<ProviderMessage["content"], { type: "unshown" }> }>;
const isShown = (message: ProviderMessage): message is ShownMessage => message.content.type !== "unshown";

export type RegisterProviderMessagesDependencies = Readonly<{
  /** Finds, joins or creates the contact; inside the transaction. */
  resolveContact: (storePhone: PhoneNumber, person: ProviderPerson) => Promise<Result<Readonly<{ id: string }>, Failure>>;
  ensureChat: (contactId: string) => Promise<Result<Chat, Failure>>;
  lockContact: (contactId: string) => Promise<Result<null, Failure>>;
  /** See `storeMessageCopies`. */
  storeCopies: (chatId: string, copies: readonly IncomingCopy[]) => Promise<Result<readonly CopyOutcome[], RegisterMobileMessageError>>;
  recordIncomingTime: (chatId: string, at: Date) => Promise<Result<null, Failure>>;
  /** The ids of these outgoing messages that are copies of a message Yoyos wrote. */
  findReplyCopies: (chatId: string, rows: readonly StoredOutgoing[]) => Promise<Result<readonly string[], RegisterMobileMessageError | Failure>>;
  markCopiesOfReply: (messageIds: readonly string[]) => Promise<Result<null, Failure>>;
  /** Inserts each once and answers the ones stored now. */
  storeUnshown: (chatId: string, messages: readonly UnshownCopy[]) => Promise<Result<readonly UnshownCopy[], Failure>>;
  recordChatActivity: (chatId: string, activity: ChatActivity) => Promise<Result<null, Failure>>;
  transaction: <T>(operation: () => Promise<Result<T, Failure>>) => Promise<Result<T, Failure>>;
  publishPhotoDue: (payload: MessagePhotoDue) => Promise<Result<void, RegisterMobileMessageError>>;
  release: (input: Readonly<{ chatId: string }>) => Promise<Result<unknown, RegisterMobileMessageError>>;
  reportPaired: (outcomes: readonly CopyOutcome[]) => void;
  reportStored: (entry: Readonly<{ companyId: CompanyId; chatId: string; history: boolean; stored: number; duplicates: number; photos: number; oldestDelayMs: number }>) => void;
  companyId: () => CompanyId;
  newMessageId: () => ChatMessageId;
  now: () => Date;
}>;

const failure = (error: RegisterMobileMessageError): Result<never, Failure> =>
  err({ code: error.code === "PERSISTENCE_UNAVAILABLE" || error.code === "EVENT_BUS_UNAVAILABLE" ? error.code : "INVALID_STORED_DATA", message: error.message });

const copyOf = (message: ShownMessage, id: ChatMessageId, receivedAt: Date, history: boolean): IncomingCopy => ({
  id, receivedAt, history, externalId: message.externalMessageId, whatsappMessageId: message.externalMessageId, direction: message.direction,
  sentAt: message.sentAt, uploadedByUserId: null, registeredBySessionId: null, sentFromAppByUserId: null,
  content: message.content.type === "text"
    ? message.content
    : { type: "image", caption: message.content.caption, imageId: null, photoState: "pending", contentHash: null },
});

type Group = Readonly<{ chatId: string; shown: readonly ShownMessage[]; outcomes: readonly CopyOutcome[]; unshown: number }>;

/** `messages` come in the order of the delivery, which the reception times keep. */
export async function registerProviderMessages(input: RegisterProviderMessagesInput, dependencies: RegisterProviderMessagesDependencies):
  ReturnType<RegisterProviderMessages> {
  if (!input.messages.length) return ok({ stored: 0, duplicates: 0 });
  const companyId = dependencies.companyId();
  let previous = 0;
  let chatId = "";
  let stored = 0;
  let duplicates = 0;
  const photos: MessagePhotoDue[] = [];

  /** Marks the copies of Yoyos, which move nothing, and moves the chat by the rest, in the store transaction. */
  async function recordStored(chat: string, outcomes: readonly CopyOutcome[], unshown: readonly UnshownCopy[]): Promise<Result<null, Failure>> {
    const outgoing = outcomes.flatMap(({ row, created, becameNew }) => (created || becameNew) && row.direction === "outgoing" && !row.fromHistory
      ? [{ id: row.id, whatsappMessageId: row.whatsappMessageId, text: row.content.type === "text" ? row.content.text : row.content.caption, receivedAt: row.receivedAt }]
      : []);
    const found = outgoing.length ? await dependencies.findReplyCopies(chat, outgoing) : ok([]);
    if (!found.success) return err({ code: found.error.code === "PERSISTENCE_UNAVAILABLE" ? found.error.code : "INVALID_STORED_DATA", message: found.error.message });
    const copiesOfReply = new Set(found.data);
    if (copiesOfReply.size) {
      const marked = await dependencies.markCopiesOfReply([...copiesOfReply]);
      if (!marked.success) return marked;
    }
    const activity = chatActivity([
      ...outcomes.filter(({ row }) => !copiesOfReply.has(row.id)).map(({ row, created, becameNew }) =>
        ({ kind: activityKind(row, created || becameNew), sentAt: row.sentAt, receivedAt: row.receivedAt })),
      ...unshown.map(({ sentAt, receivedAt }) => ({ kind: "buyer" as const, sentAt, receivedAt })),
    ]);
    const moved = activity ? await dependencies.recordChatActivity(chat, activity) : ok(null);
    if (!moved.success) return moved;
    const times = [
      ...outcomes.flatMap(({ created, row }) => created && row.direction === "incoming" ? [incomingMessageTime(row).getTime()] : []),
      ...unshown.map((message) => incomingMessageTime(message).getTime()),
    ];
    return times.length ? dependencies.recordIncomingTime(chat, new Date(Math.min(...times))) : ok(null);
  }
  for (let start = 0; start < input.messages.length; start += providerMessagesPerTransaction) {
    const messages = input.messages.slice(start, start + providerMessagesPerTransaction);
    const group = await dependencies.transaction(async (): Promise<Result<Group, Failure>> => {
      const contact = await dependencies.resolveContact(input.storePhone, input.person);
      if (!contact.success) return contact;
      const chat = await dependencies.ensureChat(contact.data.id);
      if (!chat.success) return chat;
      const locked = await dependencies.lockContact(contact.data.id);
      if (!locked.success) return locked;
      // Reception follows the order of the delivery across what is shown and what is not.
      const received = messages.map((message) => {
        previous = Math.max(dependencies.now().getTime(), previous + 1);
        return { message, receivedAt: new Date(previous) };
      });
      const shown = received.flatMap(({ message, receivedAt }) => isShown(message) ? [{ message, receivedAt }] : []);
      const copies = shown.map(({ message, receivedAt }) => copyOf(message, dependencies.newMessageId(), receivedAt, input.history));
      const written = await dependencies.storeCopies(chat.data.id, copies);
      if (!written.success) return failure(written.error);
      const unshown = await dependencies.storeUnshown(chat.data.id, received.flatMap(({ message, receivedAt }) => message.content.type === "unshown"
        ? [{ externalMessageId: message.externalMessageId, kind: message.content.kind, sentAt: message.sentAt, receivedAt }] : []));
      if (!unshown.success) return unshown;
      const recorded = await recordStored(chat.data.id, written.data, unshown.data);
      if (!recorded.success) return recorded;
      return ok({ chatId: chat.data.id, shown: shown.map(({ message }) => message), outcomes: written.data, unshown: unshown.data.length });
    });
    if (!group.success) return group;
    chatId = group.data.chatId;
    dependencies.reportPaired(group.data.outcomes);
    stored += group.data.unshown;
    duplicates += messages.length - group.data.shown.length - group.data.unshown;
    group.data.outcomes.forEach(({ created, row }, index) => {
      if (created) stored += 1;
      else duplicates += 1;
      const content = group.data.shown[index]!.content;
      // A repeated delivery finds the row still waiting and asks for its photo again.
      if (content.type === "image" && row.content.type === "image" && row.content.photoState === "pending")
        photos.push({ companyId, chatId, messageId: row.id as ChatMessageId, mediaId: content.mediaId, history: input.history });
    });
  }
  for (const photo of photos) {
    const published = await dependencies.publishPhotoDue(photo);
    if (!published.success) return failure(published.error);
  }
  if (!input.history) {
    const released = await dependencies.release({ chatId });
    if (!released.success) return failure(released.error);
  }
  dependencies.reportStored({ companyId, chatId, history: input.history, stored, duplicates, photos: photos.length,
    oldestDelayMs: dependencies.now().getTime() - Math.min(...input.messages.map((message) => message.sentAt.getTime())) });
  return ok({ stored, duplicates });
}
