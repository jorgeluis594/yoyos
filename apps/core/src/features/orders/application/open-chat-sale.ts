import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CustomerReadError } from "@core/src/features/customers/application/settle-customer";
import type { Customer, CustomerId } from "@core/src/features/customers/domain/customer";
import type { ChatSaleError, FindSaleChat } from "@core/src/features/orders/application/chat-sale";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId } from "@core/src/features/orders/domain/order";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type OpenChatSaleError = Extract<ChatSaleError, { code: "CHAT_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" }>;

export type OpenedChatSale = Readonly<{
  /** The contact's customer when it has name and phone; else the sale starts without one. */
  customer: Customer | null;
  seenOrderNumber: OrderNumber | null;
}>;

export type OpenChatSaleDependencies = Readonly<{
  findSaleChat: FindSaleChat;
  findContactCustomerId: (contactId: ContactId) => Promise<Result<CustomerId | null, PersistenceError>>;
  findCustomerForOrder: (input: Readonly<{ customerId: CustomerId }>) => Promise<Result<Customer | null, CustomerReadError>>;
  findHighestChatOrderNumber: (chatId: ChatId) => Promise<Result<OrderNumber | null, PersistenceError>>;
}>;

/** What «Nueva venta» opened from a chat starts with. Writes nothing. */
export async function openChatSale(chatId: ChatId, deps: OpenChatSaleDependencies): Promise<Result<OpenedChatSale, OpenChatSaleError>> {
  const chat = await deps.findSaleChat(chatId);
  if (!chat.success) return chat;
  if (!chat.data) return err({ code: "CHAT_NOT_FOUND", message: "The chat does not exist" });
  // Read before the customer: an order written in between must stop the save.
  const seen = await deps.findHighestChatOrderNumber(chatId);
  if (!seen.success) return seen;
  const customerId = await deps.findContactCustomerId(chat.data.contactId);
  if (!customerId.success) return customerId;
  const customer = customerId.data ? await deps.findCustomerForOrder({ customerId: customerId.data }) : ok(null);
  if (!customer.success) return customer;
  return ok({ customer: customer.data?.name && customer.data.phone ? customer.data : null, seenOrderNumber: seen.data });
}
