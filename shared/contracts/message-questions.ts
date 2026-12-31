import { z } from "zod";

/** `POST /api/messages/questions`: 200, 400, 503. */
export const openQuestionsRequestSchema = z.strictObject({ version: z.literal(1), messageIds: z.array(z.uuid()).min(1).max(100) });
export type OpenQuestionsRequest = z.infer<typeof openQuestionsRequestSchema>;

/** `text` is the question for the buyer, rendered by core in the buyer's language; `about` carries the product name(s) the question asks about, joined with commas; empty when it names none. */
export const openQuestionsResponseSchema = z.strictObject({
  version: z.literal(1),
  messages: z.array(z.strictObject({ messageId: z.uuid(), points: z.array(z.strictObject({ id: z.uuid(), text: z.string().min(1), about: z.string(),
    /** Yoyos already asked it; only for a client that sends `x-automatic-replies: 1`. */
    askedByYoyos: z.literal(true).optional() })) })),
});
export type OpenQuestionsResponse = z.infer<typeof openQuestionsResponseSchema>;
