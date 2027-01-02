/**
 * Who marked a delivery or a dispatch when it was not a person. The aggregate is a strict object that installed apps parse, so core adds
 * `deliveredBy` and `shippedByVoucher` only for a client that sends this header.
 */
export const orderFulfillmentAuthorsHeader = "x-order-fulfillment-authors";
