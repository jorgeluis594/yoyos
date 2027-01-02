import type { ChatMessageId, CompanyId } from "@core/src/features/chats/domain/mobile-message";

export type MessageCreated = Readonly<{ companyId: CompanyId; chatId: string; messageId: ChatMessageId }>;

/** A photo of the provider whose bytes are still to be brought. The event id is the message id. */
export type MessagePhotoDue = Readonly<{ companyId: CompanyId; chatId: string; messageId: ChatMessageId; mediaId: string; history: boolean }>;
/** An audio of the provider whose file is still to be brought. The event id is the message id. */
export type MessageAudioDue = MessagePhotoDue;
/** Published with a delay: the wait for a photo ended. */
export type HeldMessagesDue = Readonly<{ companyId: CompanyId; chatId: string }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { message_created: MessageCreated; message_photo_due: MessagePhotoDue; message_audio_due: MessageAudioDue; held_messages_due: HeldMessagesDue }
}
