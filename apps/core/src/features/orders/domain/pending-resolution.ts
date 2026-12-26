import { z } from "zod";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatPending, ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import type { DiscountsBefore } from "@core/src/features/orders/domain/message-discounts";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { KnownValues } from "@core/src/features/orders/domain/pending-transitions";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

export type PendingResolutionId = string & { readonly __brand: "PendingResolutionId" };

/** The product a seller added from a pending, as it was chosen. */
export type ResolvedItem = Readonly<{ productId: ProductId; variantId: VariantId; productName: string; variantAttributes: KnownValues; quantity: PositiveInteger }>;

/** What a person decided about one pending: the idempotency key, the row of «Cambios por mensajes», the unit of undo and what recognizes a late answer. */
export type PendingResolution = Readonly<{
  id: PendingResolutionId; chatId: ChatId; messageId: ChatMessageId; pendingId: ChatPendingId;
  userId: UserId; createdAt: Date; undoneAt: Date | null; readyBefore: boolean;
  pendingsBefore: readonly ChatPending[]; pendingsAfter: readonly ChatPending[];
  result:
    | Readonly<{ kind: "added"; orderId: OrderId; createdOrder: boolean; item: ResolvedItem; discountsBefore: DiscountsBefore | null; repeatedAt: Date | null }>
    | Readonly<{ kind: "declined"; orderId: OrderId | null; productIds: readonly ProductId[] }>;
}>;

/** What the late answer rule reads of a resolution. */
export type LiveResolution = Readonly<{ id: PendingResolutionId; orderId: OrderId | null; createdAt: Date; undoneAt: Date | null }> & (
  | Readonly<{ kind: "added"; item: ResolvedItem; repeatedAt: Date | null }>
  | Readonly<{ kind: "declined"; productIds: readonly ProductId[] }>);

/** A resolution counts while it is not undone and its order is the chat's open one; one without an order counts for the lifetime of a pending. */
export function isLiveResolution(resolution: Readonly<{ orderId: OrderId | null; createdAt: Date; undoneAt: Date | null }>, openOrderId: OrderId | null, now: Date, ttlMs: number): boolean {
  if (resolution.undoneAt) return false;
  if (resolution.orderId) return resolution.orderId === openOrderId;
  return now.getTime() < resolution.createdAt.getTime() + ttlMs;
}

const id = <Id extends string>() => z.uuid().transform((value) => value as Id);
export const resolvedItemSchema: z.ZodType<ResolvedItem> = z.strictObject({
  productId: id<ProductId>(), variantId: id<VariantId>(), productName: z.string().min(1), variantAttributes: z.record(z.string(), z.string()),
  quantity: z.number().int().min(1).transform((value) => value as PositiveInteger),
});
