/**
 * The in-store mark of an order. The aggregate is a strict object that installed apps parse, so core adds `inStore` only for a client
 * that sends this header.
 */
export const orderInStoreHeader = "x-order-in-store";
