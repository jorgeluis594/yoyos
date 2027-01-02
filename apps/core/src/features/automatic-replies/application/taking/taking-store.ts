import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderTakingId } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";

export type NewTaking = Readonly<{ chatId: ChatId; contactId: ContactId; orderId: OrderId | null; handoverMessageId: ChatMessageId; handedOverAt: Date; data: TakenData; dueAt: Date }>;

/** Only the named facts are written. A saved day is never taken away: a later saving that names none keeps the stored one. */
export type TakingPatch = Readonly<{
  orderId?: OrderId;
  handoverMessageId?: ChatMessageId;
  handedOverAt?: Date;
  data?: TakenData;
  savedDay?: DispatchDate;
  returnedAt?: Date | null;
  finishedAt?: Date;
  captureWithoutOrderAt?: Date | null;
  missingNotifiedAt?: Date;
  dueAt?: Date | null;
}>;

export type SavedTakingReply = Readonly<{ id: string; takingId: OrderTakingId | null; sendStartedAt: Date | null }>;
