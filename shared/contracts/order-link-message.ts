import { z } from "zod";

const orderNumber = z.number().int().positive();

/** `GET /api/orders/:orderId/link-message`: the order's link and the message that carries it to the buyer. 200, 400, 404, 503. */
export const orderLinkMessageResponseSchema = z.strictObject({
  version: z.literal(1),
  message: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ready"), number: orderNumber, url: z.url(), text: z.string().min(1).max(4000), reviewDue: z.boolean() }),
    z.strictObject({ kind: z.literal("cancelled"), number: orderNumber }),
    z.strictObject({ kind: z.literal("store_link_required"), number: orderNumber }),
  ]),
});
export type OrderLinkMessageResponse = z.infer<typeof orderLinkMessageResponseSchema>;
export type OrderLinkMessage = OrderLinkMessageResponse["message"];
