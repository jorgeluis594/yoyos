import { z } from "zod";

/** A stored tier read from the database, after converting the Decimal to a number. Anything else is INVALID_STORED_DATA. */
export const volumePriceRowSchema = z.strictObject({ minQuantity: z.number().int().min(2).max(9999), unitPrice: z.number().positive() });
