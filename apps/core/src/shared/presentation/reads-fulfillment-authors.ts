import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";

/** Whether the client reads who delivered or shipped the order. Without the header, core answers the shape installed apps parse. */
export function readsFulfillmentAuthors(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(orderFulfillmentAuthorsHeader) === "1";
}
