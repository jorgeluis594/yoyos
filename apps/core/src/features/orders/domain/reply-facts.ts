import { z } from "zod";
import type { NoIntentReason } from "@core/src/features/orders/domain/reader/readings";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ProductId } from "@core/src/features/products/domain/product";

export type ReplyFacts = Readonly<{ language: BuyerLanguage; otherLanguage: boolean; alsoForSeller: boolean; complaint: boolean; waitsForSeller: boolean }>;

export type UnavailableChoice =
  | Readonly<{ kind: "value"; productId: ProductId; attribute: string; value: string }>
  | Readonly<{ kind: "combination"; productId: ProductId; values: readonly Readonly<{ attribute: string; value: string }>[] }>
  | Readonly<{ kind: "photo_model"; value: string }>;

/** What a turn keeps of its message. No buyer text, except a catalog-like value the store does not have. */
export type ReplyReading = Readonly<{
  /** `unavailable`: missing, invalid or an unread caption. `no_text`: a photo alone. */
  facts: ReplyFacts | "unavailable" | "no_text";
  intent: "requests" | NoIntentReason | "not_sales" | "unsure" | null;
  payment: "yes" | "no" | "unsure" | null;
  lowerPrice: boolean;
  unavailable: readonly UnavailableChoice[];
}>;

export const maxUnavailableValueLength = 60;

const productId = z.uuid().transform((value) => value as ProductId);
const attribute = z.string().min(1);
const value = z.string().min(1).max(maxUnavailableValueLength);

export const unavailableChoiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("value"), productId, attribute, value }),
  z.strictObject({ kind: z.literal("combination"), productId, values: z.array(z.strictObject({ attribute, value })).min(1) }),
  z.strictObject({ kind: z.literal("photo_model"), value }),
]);

const factsSchema = z.strictObject({
  language: z.enum(["es", "pt"]), otherLanguage: z.boolean(), alsoForSeller: z.boolean(), complaint: z.boolean(), waitsForSeller: z.boolean(),
});

/** Validates `ReplyTurn.reading` on write and on read; a stored mismatch is `INVALID_STORED_DATA`. */
export const replyReadingSchema: z.ZodType<ReplyReading> = z.strictObject({
  facts: z.union([factsSchema, z.literal("unavailable"), z.literal("no_text")]),
  intent: z.enum(["requests", "greeting", "thanks", "question", "payment_report", "other", "not_sales", "unsure"]).nullable(),
  payment: z.enum(["yes", "no", "unsure"]).nullable(),
  lowerPrice: z.boolean(),
  unavailable: z.array(unavailableChoiceSchema),
});
