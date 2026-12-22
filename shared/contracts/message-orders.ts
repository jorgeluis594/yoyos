import { z } from "zod";
import { moneySchema } from "./money";

const orderNumberSchema = z.number().int().safe().min(1001);

/** `POST /api/messages/orders`: 200, 400, 503. Every id must belong to the same chat. */
export const chatOrdersRequestSchema = z.strictObject({ version: z.literal(1), messageIds: z.array(z.uuid()).min(1).max(100) });
export type ChatOrdersRequest = z.infer<typeof chatOrdersRequestSchema>;

export const chatOrdersResponseSchema = z.strictObject({
  version: z.literal(1),
  marks: z.array(z.strictObject({ messageId: z.uuid(), kind: z.enum(["created", "changed"]), order: z.strictObject({ id: z.uuid(), number: orderNumberSchema }) })),
  orderInProgress: z.strictObject({ id: z.uuid(), number: orderNumberSchema, total: moneySchema, paymentStatus: z.enum(["pending", "paid"]), balanceDue: moneySchema }).nullable(),
});
export type ChatOrdersResponse = z.infer<typeof chatOrdersResponseSchema>;
