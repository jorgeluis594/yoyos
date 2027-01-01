import { z } from "zod";
import { internationalPhonePattern } from "@shared/phone";
import { lidSchema } from "@shared/contracts/whatsapp-messages";

const phoneNumber = z.string().regex(internationalPhonePattern);

/** GET /api/messaging-connection: the number that receives through the official connection, if any. */
export const messagingConnectionResponseSchema = z.strictObject({
  version: z.literal(1),
  connection: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("none") }),
    z.strictObject({ status: z.literal("connected"), phoneNumber }),
    z.strictObject({ status: z.literal("cut"), phoneNumber }),
  ]),
});
export type MessagingConnectionResponse = z.infer<typeof messagingConnectionResponseSchema>;

/** PUT /api/messaging-connection/linked-number: the number of the phone the app linked. */
export const reportLinkedNumberRequestSchema = z.strictObject({ version: z.literal(1), accountId: lidSchema, phoneNumber });
export type ReportLinkedNumberRequest = z.infer<typeof reportLinkedNumberRequestSchema>;
export const reportLinkedNumberResponseSchema = z.strictObject({ version: z.literal(1), result: z.enum(["free", "connected_here", "connected_elsewhere"]) });
export type ReportLinkedNumberResponse = z.infer<typeof reportLinkedNumberResponseSchema>;
