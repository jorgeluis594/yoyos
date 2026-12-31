/**
 * The mark of a receipt older than products added from the chat. The aggregate is a strict object that installed apps parse, so core adds
 * `productsAddedAfterReport` only for a client that sends this header.
 */
export const orderChatAdditionsHeader = "x-order-chat-additions";
