import type { ContactReport } from "@core/src/features/contacts/domain/contact";

export type ChatMessageId = string & { readonly __brand: "ChatMessageId" };
export type NativeMessageId = string & { readonly __brand: "NativeMessageId" };
export type WhatsAppAccountId = string & { readonly __brand: "WhatsAppAccountId" };
export type WhatsAppChatId = string & { readonly __brand: "WhatsAppChatId" };
export type ProtocolMessageId = string & { readonly __brand: "ProtocolMessageId" };
export type CompanyId = string & { readonly __brand: "CompanyId" };
export type ImageId = string & { readonly __brand: "ImageId" };
export type Chat = Readonly<{ id: string; contactId: string; createdAt: Date }>;

export type MobileMessageContent =
  | Readonly<{ type: "text"; text: string }>
  | Readonly<{ type: "image"; caption: string | null; imageId: ImageId }>;

export type MobileMessageInput = Readonly<{
  externalId: NativeMessageId;
  accountId: WhatsAppAccountId;
  remoteChatId: WhatsAppChatId;
  whatsappMessageId: ProtocolMessageId;
  direction: "incoming" | "outgoing";
  /** null = unknown date. */
  sentAt: Date | null;
  /** What the phone reported about the chat's other party; empty when it reported nothing. */
  contact: ContactReport;
  content: MobileMessageContent;
  /** Who sent it from the app; absent or null when it was not sent from the app. */
  sentFromAppByUserId?: string | null;
  /** Delivered by WhatsApp as history: stored, and processed only if it later arrives as new. */
  history: boolean;
}>;

export type RegistrationContext = Readonly<{ companyId: CompanyId; uploadedByUserId: string; registeredBySessionId: string }>;
export type NewMobileMessage = MobileMessageInput & RegistrationContext & Readonly<{ id: ChatMessageId }>;
/** The reception time is taken under the contact lock, so it follows the order of storage. */
export type ReceivedMobileMessage = NewMobileMessage & Readonly<{ receivedAt: Date }>;
/** What the callers of a stored row use; a row matched across ways has no phone identity to map. */
export type MobileMessage = Readonly<{
  id: ChatMessageId; companyId: CompanyId; chatId: string; direction: "incoming" | "outgoing";
  sentAt: Date | null; receivedAt: Date; fromHistory: boolean; eventDispatchedAt: Date | null;
}>;
export type CopyPairing = Readonly<{ by: "identifier" | "text" | "photo"; deltaMs: number | null }>;
/** `filledPhoto`: a provider photo that lacked its file took the phone's. `paired`: set when this copy joined the two ways, to report after the commit. */
export type StoreOutcome = Readonly<{ created: boolean; becameNew: boolean; filledPhoto: boolean; paired?: CopyPairing; message: MobileMessage }>;
export type RegisterOutcome = Readonly<{ status: "stored" | "duplicate"; messageId: ChatMessageId; eventId: ChatMessageId; receivedAt: Date }>;
export type RegisterMobileMessageError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "EVENT_BUS_UNAVAILABLE" | "INVALID_STORED_DATA" | "INVALID_EVENT" | "IMAGE_NOT_FOUND"; message: string }>;

/**
 * When an incoming message was sent: WhatsApp's send time, or the stored time when the phone gave none. Never later than the stored time,
 * because a message cannot be sent after Yoyos received it, so a device clock that runs ahead never moves a contact into a future week.
 */
export function incomingMessageTime(message: Pick<MobileMessage, "sentAt" | "receivedAt">): Date {
  const sentAt = message.sentAt;
  return sentAt !== null && sentAt.getTime() < message.receivedAt.getTime() ? sentAt : message.receivedAt;
}
