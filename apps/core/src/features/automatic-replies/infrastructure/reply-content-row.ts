import { z } from "zod";
import { currencies } from "@shared/money";
import { unavailableChoiceSchema } from "@core/src/features/orders/reply-facts-composition";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const orderId = z.uuid().transform((value) => value as OrderId);
const productId = z.uuid().transform((value) => value as ProductId);
const variantId = z.uuid().transform((value) => value as VariantId);
const pendingId = z.uuid().transform((value) => value as ChatPendingId);
const name = z.string().min(1);
// A removed line has no units left, so zero is allowed.
const quantity = z.number().int().min(0);
const lineFields = { variantId, product: name, values: z.array(name), quantity };
export const replyLineSchema = z.strictObject(lineFields);
export const moneySchema = z.strictObject({ amount: z.number().finite().min(0), currency: z.enum(currencies) });

export const replyQuestionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("options"), pendingId, quantity: z.number().int().min(1), product: name, known: z.record(z.string(), z.string()),
    options: z.array(z.strictObject({ name, values: z.array(name) })).min(1) }),
  z.strictObject({ kind: z.literal("which_product"), pendingId, products: z.array(z.strictObject({ productId, name })).min(2) }),
]);

// The name of the product each unavailable choice is about joins the choice the reading left.
const unavailable = z.unknown().transform((raw, context) => {
  const parsed = z.looseObject({ product: name.nullable() }).safeParse(raw);
  const { product, ...rest } = parsed.success ? parsed.data : { product: undefined };
  const choice = unavailableChoiceSchema.safeParse(rest);
  if (!parsed.success || !choice.success) {
    context.addIssue({ code: "custom", message: "Invalid unavailable choice" });
    return z.NEVER;
  }
  return { ...choice.data, product: product as string | null };
});

export const stillMissingSchema = z.array(z.union([z.strictObject({ product: name, options: z.array(name) }), z.strictObject({ candidates: z.array(name).min(2) })]));

/** Validates the `content` of a reply (a row without `purpose`) on write and on read; a stored mismatch is `INVALID_STORED_DATA`. */
export const replyContentSchema: z.ZodType<ReplyContent> = z.strictObject({
  language: z.enum(["es", "pt"]),
  changes: z.array(z.strictObject({ kind: z.enum(["added", "changed", "removed"]), ...lineFields })),
  unavailable: z.array(unavailable),
  stillMissing: stillMissingSchema,
  question: replyQuestionSchema.nullable(),
  complete: z.strictObject({
    orderId, lines: z.array(replyLineSchema).min(1),
    total: moneySchema, link: name,
    // Replies stored before the buyer was told what was paid carry neither.
    payment: z.strictObject({ paid: moneySchema, balance: moneySchema }).nullable().default(null),
    linkPurpose: z.enum(["confirm", "pay", "see"]).default("confirm"),
  }).nullable(),
});
