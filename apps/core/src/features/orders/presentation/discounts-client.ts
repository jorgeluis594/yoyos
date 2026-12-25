import { deliveryDispatchHeader } from "@shared/contracts/delivery-dispatch";
import { orderDiscountsHeader } from "@shared/contracts/order-discounts";

/** Sent by the seller's web on every order read and write and on its quotations, so core answers with the discounts and the dispatch days and takes them into account. */
export const discountHeaders: Readonly<Record<string, string>> = { [orderDiscountsHeader]: "1", [deliveryDispatchHeader]: "1" };
