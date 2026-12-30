import { orderInStoreHeader } from "@shared/contracts/order-in-store";

/** Whether the client understands the in-store mark of an order. Without the header, core answers the shape installed apps parse. */
export function readsInStore(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(orderInStoreHeader) === "1";
}
