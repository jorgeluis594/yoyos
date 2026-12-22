import { z } from "zod";
import { lidSchema } from "./whatsapp-messages";

/** `POST /api/contacts/names`: 200, 400, 503. Contacts core does not know are absent from the answer. */
export const contactNamesRequestSchema = z.strictObject({
  version: z.literal(1),
  contacts: z.array(z.strictObject({ accountId: lidSchema, chatId: lidSchema })).min(1).max(500),
});
export type ContactNamesRequest = z.infer<typeof contactNamesRequestSchema>;

export const contactNamesResponseSchema = z.strictObject({
  version: z.literal(1),
  contacts: z.array(z.strictObject({ accountId: lidSchema, chatId: lidSchema, customerName: z.string().min(1).nullable() })),
});
export type ContactNamesResponse = z.infer<typeof contactNamesResponseSchema>;
