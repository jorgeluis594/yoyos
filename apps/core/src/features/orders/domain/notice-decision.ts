import { z } from "zod";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";

export type ReplyNotice =
  | Readonly<{ kind: "reply_not_sent" | "lower_price" | "payment_reported" | "needs_answer" }>
  | Readonly<{ kind: "short_stock"; orderId: OrderId; productIds: readonly ProductId[]; more: number }>
  | Readonly<{ kind: "without_stock"; productId: ProductId }>;

/** Which notice a message with a turn deserves. A message without one keeps the column null and today's rules. */
export type NoticeDecision =
  | Readonly<{ kind: "undecided" | "none" }>
  /** Today's rules over the outcomes nobody answered. `others`: what else applies, by precedence, so it is not lost if those end up saying nothing. */
  | Readonly<{ kind: "outcomes"; positions: readonly number[]; others: readonly ReplyNotice[]; alsoChangedOrderId?: OrderId }>
  /** `alsoChangedOrderId`: the notice also tells that this confirmed or paid order changed. */
  | Readonly<{ kind: "reply"; notice: ReplyNotice; alsoWrote: boolean; alsoChangedOrderId?: OrderId }>;

const orderId = z.uuid().transform((value) => value as OrderId);
const productId = z.uuid().transform((value) => value as ProductId);
const count = z.number().int().min(0);

const replyNoticeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["reply_not_sent", "lower_price", "payment_reported", "needs_answer"]) }),
  z.strictObject({ kind: z.literal("short_stock"), orderId, productIds: z.array(productId).min(1), more: count }),
  z.strictObject({ kind: z.literal("without_stock"), productId }),
]);

/** Validates `ChatMessageOutcome.noticeDecision` on write and on read; a stored mismatch is `INVALID_STORED_DATA`. */
export const noticeDecisionSchema: z.ZodType<NoticeDecision> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["undecided", "none"]) }),
  z.strictObject({ kind: z.literal("outcomes"), positions: z.array(count), others: z.array(replyNoticeSchema), alsoChangedOrderId: orderId.optional() }),
  z.strictObject({ kind: z.literal("reply"), notice: replyNoticeSchema, alsoWrote: z.boolean(), alsoChangedOrderId: orderId.optional() }),
]);
