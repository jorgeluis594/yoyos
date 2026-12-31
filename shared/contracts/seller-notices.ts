import { z } from "zod";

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
  ]),
});
export type SellerNoticeTargetResponse = z.infer<typeof sellerNoticeTargetResponseSchema>;

/** The `data` of the push of a team notice, one that belongs to no buyer message; its target is asked on tap. */
export const teamNoticeDataSchema = z.strictObject({
  v: z.literal(1),
  companyId: z.uuid(),
  teamNoticeId: z.uuid(),
});
export type TeamNoticeData = z.infer<typeof teamNoticeDataSchema>;

/** GET /api/team-notices/:id/target: 404 for a notice of another business. */
export const teamNoticeTargetResponseSchema = z.strictObject({
  version: z.literal(1),
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("order"), orderId: z.uuid() }),
    z.strictObject({ kind: z.literal("customer_message"), messageId: z.uuid() }),
    z.strictObject({ kind: z.literal("automatic_replies") }),
  ]),
});
export type TeamNoticeTargetResponse = z.infer<typeof teamNoticeTargetResponseSchema>;
