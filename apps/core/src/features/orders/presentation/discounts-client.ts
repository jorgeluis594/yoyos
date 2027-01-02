import { deliveryDispatchHeader } from "@shared/contracts/delivery-dispatch";
import { orderDiscountsHeader } from "@shared/contracts/order-discounts";
import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";

/** Sent by the seller's web on every order read and write and on its quotations, so core answers with the discounts, the dispatch days and who delivered or shipped, and takes them into account. */
export const discountHeaders: Readonly<Record<string, string>> = { [orderDiscountsHeader]: "1", [deliveryDispatchHeader]: "1", [orderFulfillmentAuthorsHeader]: "1" };
