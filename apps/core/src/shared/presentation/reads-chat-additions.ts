import { orderChatAdditionsHeader } from "@shared/contracts/order-chat-additions";

/** Whether the client reads the mark of a receipt older than a chat addition. Without the header, core answers the shape installed apps parse. */
export function readsChatAdditions(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(orderChatAdditionsHeader) === "1";
}
