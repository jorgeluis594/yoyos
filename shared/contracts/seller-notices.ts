import { z } from "zod";
import { internationalPhonePattern } from "@shared/phone";

/** The `data` of a seller notice push. It never carries an order id: the order is resolved on tap. */
export const sellerNoticeDataSchema = z.strictObject({
  v: z.literal(1),
  companyId: z.uuid(),
  messageId: z.uuid(),
  target: z.enum(["message", "order"]),
});
export type SellerNoticeData = z.infer<typeof sellerNoticeDataSchema>;

export const sellerNoticeTargetResponseSchema = z.strictObject({
  version: z.literal(1),
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("message") }),
    z.strictObject({ kind: z.literal("order"), orderId: z.uuid() }),
    z.strictObject({ kind: z.literal("customer_message") }),
  ]),
});
export type SellerNoticeTargetResponse = z.infer<typeof sellerNoticeTargetResponseSchema>;

/** GET /api/seller-notices/:messageId/customer-message: who wrote and when, never what they wrote. */
export const customerMessageResponseSchema = z.strictObject({
  version: z.literal(1),
  buyer: z.strictObject({
    name: z.string().min(1).nullable(),
    phone: z.string().regex(internationalPhonePattern).nullable(),
    username: z.string().min(1).nullable(),
  }),
  sentAt: z.iso.datetime({ offset: false }),
  content: z.enum(["text", "photo"]),
  /** The latest order of the chat, also a closed one. */
  latestOrder: z.strictObject({ id: z.uuid(), number: z.number().int().positive() }).nullable(),
});
export type CustomerMessageResponse = z.infer<typeof customerMessageResponseSchema>;
