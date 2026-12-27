import { registerWhatsAppMessageRequestSchema, type RegisterWhatsAppMessageRequest } from "@shared/contracts/whatsapp-messages";
import type { ContactReport, ContactUsername } from "@core/src/features/contacts";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { ImageId, MobileMessageInput, NativeMessageId, WhatsAppAccountId, WhatsAppChatId, ProtocolMessageId } from "@core/src/features/chats/domain/mobile-message";

export function parseMobileMessage(input: unknown): MobileMessageInput | null {
  const parsed = registerWhatsAppMessageRequestSchema.safeParse(input);
  return parsed.success ? toMobileMessageInput(parsed.data) : null;
}

export function toMobileMessageInput(request: RegisterWhatsAppMessageRequest): MobileMessageInput {
  const message = request.message;
  return {
    externalId: message.id as NativeMessageId,
    accountId: message.accountId as WhatsAppAccountId,
    remoteChatId: message.chatId as WhatsAppChatId,
    whatsappMessageId: message.whatsappMessageId as ProtocolMessageId,
    direction: message.direction,
    sentAt: message.timestamp === undefined ? null : new Date(message.timestamp),
    contact: toContactReport(message.contact),
    history: message.history === true,
    ...(message.sentFromApp === undefined ? {} : { sentFromAppByUserId: message.sentFromApp.userId }),
    content: message.content.type === "text" ? { type: "text", text: message.content.text } : {
      type: "image", imageId: message.content.imageId as ImageId, caption: message.content.caption ?? null,
    },
  };
}

function toContactReport(contact: NonNullable<RegisterWhatsAppMessageRequest["message"]["contact"]> | undefined): ContactReport {
  if (contact === undefined) return {};
  return {
    ...(contact.phone === undefined ? {} : { phone: contact.phone as PhoneNumber }),
    ...(contact.username === undefined ? {} : { username: contact.username as ContactUsername }),
  };
}
