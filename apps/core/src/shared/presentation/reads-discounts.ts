import { orderDiscountsHeader } from "@shared/contracts/order-discounts";

/** Whether the client understands discounts. Without the header, core answers the shapes installed apps parse. */
export function readsDiscounts(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(orderDiscountsHeader) === "1";
}
