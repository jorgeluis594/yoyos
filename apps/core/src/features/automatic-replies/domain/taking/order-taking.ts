import type { DispatchDate } from "@shared/dispatch-date";
import type { TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId, OrderId } from "@core/src/features/orders/domain/order";

export type OrderTakingId = string & { readonly __brand: "OrderTakingId" };

/** What a message of a taking is for. */
export const takingPurposes = ["data", "total", "still_missing", "closing"] as const;
export type TakingPurpose = (typeof takingPurposes)[number];

/** An order Yoyos takes in a chat after a handover. Only facts: its state is derived from the order and the setting. */
export type OrderTaking = Readonly<{
  id: OrderTakingId;
  chatId: ChatId;
  contactId: ContactId;
  orderId: OrderId | null;
  handoverMessageId: ChatMessageId;
  handedOverAt: Date;
  /** The first handover: a later one moves `handedOverAt` only. */
  startedAt: Date;
  data: TakenData;
  savedDay: DispatchDate | null;
  returnedAt: Date | null;
  finishedAt: Date | null;
  captureWithoutOrderAt: Date | null;
  missingNotifiedAt: Date | null;
  /** When it has to be looked at again, or when it ends while it has no order. */
  dueAt: Date | null;
}>;
