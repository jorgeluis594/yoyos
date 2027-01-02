import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessageAudioDue, MessagePhotoDue } from "@core/src/features/chats/application/events";
import type { CopyContent, CopyOutcome, IncomingCopy } from "@core/src/features/chats/domain/message-copy";
import { incomingMessageTime, type Chat, type ChatMessageId, type CompanyId, type RegisterMobileMessageError } from "@core/src/features/chats/domain/mobile-message";
import type { ProviderMessage, ProviderPerson } from "@core/src/features/chats/domain/provider-message";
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

export type RegisterProviderMessagesDependencies = Readonly<{
  /** Finds, joins or creates the contact; inside the transaction. */
  resolveContact: (storePhone: PhoneNumber, person: ProviderPerson) => Promise<Result<Readonly<{ id: string }>, Failure>>;
  ensureChat: (contactId: string) => Promise<Result<Chat, Failure>>;
  lockContact: (contactId: string) => Promise<Result<null, Failure>>;
  /** See `storeMessageCopies`. */
  storeCopies: (chatId: string, copies: readonly IncomingCopy[]) => Promise<Result<readonly CopyOutcome[], RegisterMobileMessageError>>;
  recordIncomingTime: (chatId: string, at: Date) => Promise<Result<null, Failure>>;
  transaction: <T>(operation: () => Promise<Result<T, Failure>>) => Promise<Result<T, Failure>>;
  publishPhotoDue: (payload: MessagePhotoDue) => Promise<Result<void, RegisterMobileMessageError>>;
  publishAudioDue: (payload: MessageAudioDue) => Promise<Result<void, RegisterMobileMessageError>>;
  release: (input: Readonly<{ chatId: string }>) => Promise<Result<unknown, RegisterMobileMessageError>>;
  reportPaired: (outcomes: readonly CopyOutcome[]) => void;
  reportStored: (entry: Readonly<{ companyId: CompanyId; chatId: string; history: boolean; stored: number; duplicates: number; photos: number; audios: number; oldestDelayMs: number }>) => void;
  companyId: () => CompanyId;
  newMessageId: () => ChatMessageId;
  now: () => Date;
}>;

const failure = (error: RegisterMobileMessageError): Result<never, Failure> =>
  err({ code: error.code === "PERSISTENCE_UNAVAILABLE" || error.code === "EVENT_BUS_UNAVAILABLE" ? error.code : "INVALID_STORED_DATA", message: error.message });

function copyContentOf(content: ProviderMessage["content"]): CopyContent {
  if (content.type === "text") return content;
  if (content.type === "audio") return { type: "audio", mediaId: content.mediaId, key: null };
  return { type: "image", caption: content.caption, imageId: null, photoState: "pending", contentHash: null };
}

const copyOf = (message: ProviderMessage, id: ChatMessageId, receivedAt: Date, history: boolean): IncomingCopy => ({
  id, receivedAt, history, externalId: message.externalMessageId, whatsappMessageId: message.externalMessageId, direction: message.direction,
  sentAt: message.sentAt, uploadedByUserId: null, registeredBySessionId: null, sentFromAppByUserId: null,
  content: copyContentOf(message.content),
});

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
  const audios: MessageAudioDue[] = [];
  for (let start = 0; start < input.messages.length; start += providerMessagesPerTransaction) {
    const messages = input.messages.slice(start, start + providerMessagesPerTransaction);
    const group = await dependencies.transaction(async (): Promise<Result<Readonly<{ chatId: string; outcomes: readonly CopyOutcome[] }>, Failure>> => {
      const contact = await dependencies.resolveContact(input.storePhone, input.person);
      if (!contact.success) return contact;
      const chat = await dependencies.ensureChat(contact.data.id);
      if (!chat.success) return chat;
      const locked = await dependencies.lockContact(contact.data.id);
      if (!locked.success) return locked;
      const copies = messages.map((message) => {
        previous = Math.max(dependencies.now().getTime(), previous + 1);
        return copyOf(message, dependencies.newMessageId(), new Date(previous), input.history);
      });
      const written = await dependencies.storeCopies(chat.data.id, copies);
      if (!written.success) return failure(written.error);
      // An audio alone is not counted as a new chat: nothing shows it yet.
      const times = written.data.flatMap(({ created, row }) => created && row.direction === "incoming" && row.content.type !== "audio" ? [incomingMessageTime(row).getTime()] : []);
      if (times.length) {
        const recorded = await dependencies.recordIncomingTime(chat.data.id, new Date(Math.min(...times)));
        if (!recorded.success) return recorded;
      }
      return ok({ chatId: chat.data.id, outcomes: written.data });
    });
    if (!group.success) return group;
    chatId = group.data.chatId;
    dependencies.reportPaired(group.data.outcomes);
    group.data.outcomes.forEach(({ created, row }, index) => {
      if (created) stored += 1;
      else duplicates += 1;
      const content = messages[index]!.content;
      // A repeated delivery finds the row still waiting and asks for its photo again.
      if (content.type === "image" && row.content.type === "image" && row.content.photoState === "pending")
        photos.push({ companyId, chatId, messageId: row.id as ChatMessageId, mediaId: content.mediaId, history: input.history });
      if (content.type === "audio" && row.content.type === "audio" && row.content.key === null)
        audios.push({ companyId, chatId, messageId: row.id as ChatMessageId, mediaId: content.mediaId, history: input.history });
    });
  }
  for (const photo of photos) {
    const published = await dependencies.publishPhotoDue(photo);
    if (!published.success) return failure(published.error);
  }
  for (const audio of audios) {
    const published = await dependencies.publishAudioDue(audio);
    if (!published.success) return failure(published.error);
  }
  if (!input.history) {
    const released = await dependencies.release({ chatId });
    if (!released.success) return failure(released.error);
  }
  dependencies.reportStored({ companyId, chatId, history: input.history, stored, duplicates, photos: photos.length, audios: audios.length,
    oldestDelayMs: dependencies.now().getTime() - Math.min(...input.messages.map((message) => message.sentAt.getTime())) });
  return ok({ stored, duplicates });
}
