import { orderDiscountsHeader } from "@shared/contracts/order-discounts";

/** Sent by the seller's web on every order read and write, so core answers with the discounts and takes them into account. */
export const discountHeaders: Readonly<Record<string, string>> = { [orderDiscountsHeader]: "1" };
