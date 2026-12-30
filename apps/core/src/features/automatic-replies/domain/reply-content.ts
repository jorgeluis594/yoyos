import { z } from "zod";
import { currencies, type Money } from "@shared/money";
import { unavailableChoiceSchema, type UnavailableChoice } from "@core/src/features/orders/domain/reply-facts";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** A line of the order as a complete reply lists it: «1 × Polo básico · Negro · M». */
export type ReplyLine = Readonly<{ variantId: VariantId; product: string; values: readonly string[]; quantity: number }>;

export type ReplyQuestion =
  | Readonly<{ kind: "options"; pendingId: ChatPendingId; quantity: number; product: string; options: readonly Readonly<{ name: string; values: readonly string[] }>[] }>
  | Readonly<{ kind: "which_product"; pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }>;

export type ReplyContent = Readonly<{
  /** Of the fixed text: the country's with `otherLanguage`; without text, the buyer's last known, then the country's. */
  language: BuyerLanguage;
  changes: readonly (ReplyLine & Readonly<{ kind: "added" | "changed" | "removed" }>)[];
  unavailable: readonly (UnavailableChoice & Readonly<{ product: string | null }>)[];
  stillMissing: readonly Readonly<{ product: string; options: readonly string[] }>[];
  question: ReplyQuestion | null;
  complete: Readonly<{ orderId: OrderId; lines: readonly ReplyLine[]; total: Money; link: string }> | null;
}>;

const orderId = z.uuid().transform((value) => value as OrderId);
const productId = z.uuid().transform((value) => value as ProductId);
const variantId = z.uuid().transform((value) => value as VariantId);
const pendingId = z.uuid().transform((value) => value as ChatPendingId);
const name = z.string().min(1);
// A removed line has no units left, so zero is allowed.
const quantity = z.number().int().min(0);
const lineFields = { variantId, product: name, values: z.array(name), quantity };

const question = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("options"), pendingId, quantity: z.number().int().min(1), product: name,
    options: z.array(z.strictObject({ name, values: z.array(name).min(1) })).min(1) }),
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

/** Validates `BuyerReply.content` on write and on read; a stored mismatch is `INVALID_STORED_DATA`. */
export const replyContentSchema: z.ZodType<ReplyContent> = z.strictObject({
  language: z.enum(["es", "pt"]),
  changes: z.array(z.strictObject({ kind: z.enum(["added", "changed", "removed"]), ...lineFields })),
  unavailable: z.array(unavailable),
  stillMissing: z.array(z.strictObject({ product: name, options: z.array(name) })),
  question: question.nullable(),
  complete: z.strictObject({
    orderId, lines: z.array(z.strictObject(lineFields)).min(1),
    total: z.strictObject({ amount: z.number().finite().min(0), currency: z.enum(currencies) }), link: name,
  }).nullable(),
});
