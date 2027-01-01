import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ContactId, CompanyId, UserId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ImageId } from "@core/src/features/products/domain/product";

export type ChatSourceMessage = Readonly<{
  id: ChatMessageId;
  companyId: CompanyId;
  chatId: ChatId;
  contactId: ContactId;
  direction: "incoming" | "outgoing";
  /** The seller of the orders this message creates; null when the provider brought it. */
  uploadedByUserId: UserId | null;
  type: "text" | "image";
  imageId: ImageId | null; // null for text messages and for a photo that could not be brought
  text: string | null;
  caption: string | null;
  /** The times that anchor the context window and the trace's expiry. */
  sentAt: Date | null;
  receivedAt: Date;
  /** The provider's id of the message, which a message Yoyos sent also carries. */
  externalId: string | null;
  /** The row of a list the buyer picked. */
  chosenOption: string | null;
  fromHistory: boolean;
}>;
