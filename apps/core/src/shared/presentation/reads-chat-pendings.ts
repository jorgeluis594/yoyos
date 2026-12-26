import { chatPendingsHeader } from "@shared/contracts/order-review";

/** Whether the client opens the chat of a «Por resolver» point. Without the header, core answers the points installed apps parse. */
export function readsChatPendings(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(chatPendingsHeader) === "1";
}
