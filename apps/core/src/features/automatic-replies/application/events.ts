import type { CompanyId } from "@shared/identity";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

/** A chat has turns to reply to. */
export type BuyerReplyDue = Readonly<{ companyId: CompanyId; chatId: ChatId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { buyer_reply_due: BuyerReplyDue }
}
