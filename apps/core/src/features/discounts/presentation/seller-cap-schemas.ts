import { z } from "zod";

/** The body and the answer of `/api/discounts/seller-cap`; web only. Whether the percentage is valid is the domain's answer. */
export const sellerCapSchema = z.strictObject({ percent: z.number().nullable(), version: z.number().int().min(0) });
