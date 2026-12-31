import { z } from "zod";

/** `GET` and `PUT /api/order-closing`: when a chat order of the company stops accepting products. */
export const orderClosingSettingsSchema = z.strictObject({
  version: z.literal(1),
  closing: z.enum(["confirmation_or_payment", "dispatch"]),
});

export type OrderClosingSettings = z.infer<typeof orderClosingSettingsSchema>;
