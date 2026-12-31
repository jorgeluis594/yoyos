import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { orderReviewErrorSchema, type OrderReviewError, type OrderReviewResponse } from "@shared/contracts/order-review";
import { automaticRepliesHeader } from "@shared/contracts/automatic-replies";
import { undoMessageErrorSchema, undoMessageResponseSchema } from "@shared/contracts/order-message-undo";
import { RequestError, requestJson } from "@core/app/lib/request";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";
import type { MessageRow } from "@core/src/features/orders/presentation/message-changes-block";

export type LoadedReview = Readonly<{ review: OrderReviewResponse; order: OrderAggregateResponse }>;

/** Of every request that answers a review: the web shows discounts and what Yoyos asked. */
export const reviewHeaders = { ...discountHeaders, [automaticRepliesHeader]: "1" };

export const reviewPath = (orderId: string, suffix: string) => `/api/orders/${encodeURIComponent(orderId)}${suffix}`;

export const defaultRetryDelaysMs: readonly number[] = [1500, 3000];

/**
 * Repeats a request that got no answer, with the same ids, until it gets one: a repeat never applies a change twice.
 * `onNoAnswer` runs before each wait so the screen can say it is verifying.
 */
export async function untilAnswered<T>(attempt: () => Promise<T>, delays: readonly number[], onNoAnswer: () => void): Promise<T> {
  for (const delay of delays) {
    try { return await attempt(); }
    // Status 0 sent nothing and any other error that is not a refusal left no answer.
    catch (error) { if (error instanceof RequestError && error.status !== 0) throw error; }
    onNoAnswer();
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return attempt();
}

/** Why core refused to confirm a review; `null` for any other failure. */
export function confirmRefusal(error: unknown): OrderReviewError | null {
  if (!(error instanceof RequestError) || ![400, 409, 422].includes(error.status)) return null;
  return orderReviewErrorSchema.safeParse(error.body).data ?? null;
}

export const undoRefused = (error: unknown) => error instanceof RequestError && error.status === 409 && undoMessageErrorSchema.safeParse(error.body).success;

/** **Deshacer** of a message, the same from the page and from the review dialog. */
export const undoMessageMutation = (orderId: string, delays: readonly number[], onNoAnswer: (row: MessageRow) => void) => ({
  mutationFn: (row: MessageRow) => untilAnswered(() => requestJson(reviewPath(orderId, `/messages/${encodeURIComponent(row.messageId)}/undo`), undoMessageResponseSchema,
    { method: "POST", headers: reviewHeaders }), delays, () => onNoAnswer(row)),
});
