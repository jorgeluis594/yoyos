import { internationalPhonePattern } from "@shared/phone";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type FindCustomerMessageError = Failure | Readonly<{ code: "CUSTOMER_MESSAGE_NOT_FOUND"; message: string }>;

/** What is stored of a provider message and its contact. */
export type ProviderMessageFacts = Readonly<{ chatId: ChatId; content: "text" | "photo"; sentAt: Date; customerName: string | null; phone: string | null; username: string | null }>;

export type CustomerMessage = Readonly<{
  buyer: Readonly<{ name: string | null; phone: string | null; username: string | null }>;
  sentAt: Date;
  content: "text" | "photo";
  /** The latest order of the chat, also a closed one. */
  latestOrder: Readonly<{ id: OrderId; number: number }> | null;
}>;

export type FindCustomerMessageDependencies = Readonly<{
  findProviderMessage: (messageId: ChatMessageId) => Promise<Result<ProviderMessageFacts | null, Failure>>;
  findLatestChatOrder: (chatId: ChatId) => Promise<Result<OrderId | null, Failure>>;
  findOrderNumbers: (ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, Failure>>;
}>;

const notFound = err({ code: "CUSTOMER_MESSAGE_NOT_FOUND" as const, message: "Message not found" });

/** Who wrote a message that only the provider has, so the seller can find the person in WhatsApp Business. Never what it says. */
export async function findCustomerMessage(messageId: ChatMessageId, deps: FindCustomerMessageDependencies): Promise<Result<CustomerMessage, FindCustomerMessageError>> {
  const found = await deps.findProviderMessage(messageId);
  if (!found.success) return found;
  if (!found.data) return notFound;
  const { chatId, content, sentAt, customerName, phone, username } = found.data;
  const latest = await deps.findLatestChatOrder(chatId);
  if (!latest.success) return latest;
  const numbers = latest.data ? await deps.findOrderNumbers([latest.data]) : ok<ReadonlyMap<OrderId, number>>(new Map());
  if (!numbers.success) return numbers;
  const number = latest.data ? numbers.data.get(latest.data) : undefined;
  return ok({
    buyer: { name: customerName?.trim() || null, phone: phone && internationalPhonePattern.test(phone) ? phone : null, username: username || null },
    sentAt, content, latestOrder: latest.data && number !== undefined ? { id: latest.data, number } : null,
  });
}
