import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { orderAggregateSchema, type OrderAggregateResponse } from "@shared/contracts/orders";
import { confirmOrderReviewResponseSchema, orderReviewErrorSchema, orderReviewResponseSchema, undoRefusalSchema, type ConfirmOrderReviewRequest, type ConfirmOrderReviewResponse, type OrderReviewError, type OrderReviewResponse } from "@shared/contracts/order-review";
import { undoMessageResponseSchema, undoMessageErrorSchema } from "@shared/contracts/order-message-undo";
import { z } from "zod";
import type { VariantPricing } from "@shared/volume-prices";
import { leaveWhenRefused } from "@core/app/lib/access-refusal";
import { jsonBody, RequestError, requestJson } from "@core/app/lib/request";
import { variantPricesQuery } from "@core/src/features/orders/presentation/use-kept-pricing";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";

/** `no_answer` is a request that may or may not have been applied (network, timeout, unreadable answer): the caller repeats it with the same id. */
export type ReviewApiError = Readonly<{ code: "not_found" | "unavailable" | "no_answer"; message: string }>;
export type LoadedReview = Readonly<{ review: OrderReviewResponse; order: OrderAggregateResponse }>;
export type UndoRefusal = z.infer<typeof undoRefusalSchema>;
export type UndoApiError = ReviewApiError | Readonly<{ code: "refused"; message: string; reason: UndoRefusal; variantId: string | null }>;
export type ConfirmApiError = ReviewApiError | Readonly<{ code: "refused"; message: string; error: OrderReviewError }>;

/** The web seller's calls to the review API. The dialog takes it as a prop so its tests run on fakes. */
export type OrderReviewApi = Readonly<{
  /** The review with all its message rows and the order, read in parallel. */
  load: (orderId: string) => Promise<Result<LoadedReview, ReviewApiError>>;
  confirm: (orderId: string, request: ConfirmOrderReviewRequest) => Promise<Result<ConfirmOrderReviewResponse, ConfirmApiError>>;
  undo: (orderId: string, messageId: string) => Promise<Result<Readonly<{ order: OrderAggregateResponse; review: OrderReviewResponse }>, UndoApiError>>;
  /** Best effort: retried once, then dropped. */
  recordLinkAction: (orderId: string, input: Readonly<{ id: string; action: "copy" | "open" | "send" }>) => Promise<void>;
  /** Sale price and tiers of the corrected variants, for the estimate; `null` when the read fails and the stored prices stay. */
  variantPrices: (variantIds: readonly string[]) => Promise<Readonly<Record<string, VariantPricing>> | null>;
}>;

const path = (orderId: string, suffix: string) => `/api/orders/${encodeURIComponent(orderId)}${suffix}`;

/** A refusal of access leaves the screen; status 0, and an answer that is missing or unreadable, may be asked again. */
function failure(error: unknown): ReviewApiError {
  leaveWhenRefused(error);
  if (!(error instanceof RequestError) || error.status === 0) return { code: "no_answer", message: "No answer" };
  return error.status === 404 ? { code: "not_found", message: "Not found" } : { code: "unavailable", message: "Unavailable" };
}

// Each request is the function of the query or mutation that runs it; they answer a `Result`, which `untilAnswered` reads.
const { queryFn: load } = { queryFn: async (orderId: string): Promise<Result<LoadedReview, ReviewApiError>> => {
  try {
    const [review, order] = await Promise.all([requestJson(path(orderId, "/review?rows=all"), orderReviewResponseSchema, { headers: discountHeaders }),
      requestJson(path(orderId, "/aggregate"), orderAggregateSchema, { headers: discountHeaders })]);
    return ok({ review, order });
  } catch (error) { return err(failure(error)); }
} };

const { mutationFn: confirm } = { mutationFn: async (orderId: string, request: ConfirmOrderReviewRequest): Promise<Result<ConfirmOrderReviewResponse, ConfirmApiError>> => {
  try { return ok(await requestJson(path(orderId, "/reviews"), confirmOrderReviewResponseSchema, jsonBody("POST", request, discountHeaders))); }
  catch (error) {
    const refused = error instanceof RequestError && [400, 409, 422].includes(error.status) ? orderReviewErrorSchema.safeParse(error.body) : null;
    return err(refused?.success ? { code: "refused", message: refused.data.error, error: refused.data } : failure(error));
  }
} };

const { mutationFn: undo } = { mutationFn: async (orderId: string, messageId: string): Promise<Result<Readonly<{ order: OrderAggregateResponse; review: OrderReviewResponse }>, UndoApiError>> => {
  try { return ok(await requestJson(path(orderId, `/messages/${encodeURIComponent(messageId)}/undo`), undoMessageResponseSchema, { method: "POST", headers: discountHeaders })); }
  catch (error) {
    const refused = error instanceof RequestError && error.status === 409 ? undoMessageErrorSchema.safeParse(error.body) : null;
    return err(refused?.success ? { code: "refused", message: refused.data.error, reason: refused.data.reason, variantId: refused.data.variantId ?? null } : failure(error));
  }
} };

const { mutationFn: recordLinkAction } = { mutationFn: async (orderId: string, input: Readonly<{ id: string; action: "copy" | "open" | "send" }>): Promise<void> => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try { await requestJson(path(orderId, "/link-actions"), z.null(), jsonBody("POST", { version: 1, ...input }, discountHeaders)); return; }
    catch (error) {
      leaveWhenRefused(error);
      if (error instanceof RequestError && error.status !== 0 && error.status < 500) return;
    }
  }
} };

const variantPrices: OrderReviewApi["variantPrices"] = (variantIds) => variantPricesQuery(variantIds).queryFn({}).catch((error: unknown) => { leaveWhenRefused(error); return null; });

export const webOrderReviewApi: OrderReviewApi = { load, confirm, undo, recordLinkAction, variantPrices };

export const defaultRetryDelaysMs: readonly number[] = [1500, 3000];

/**
 * Repeats a request that got no answer, with the same ids, until it gets one: a repeat never applies a change twice.
 * `onNoAnswer` runs before each wait so the screen can say it is verifying.
 */
export async function untilAnswered<T, E extends AppError>(attempt: () => Promise<Result<T, E>>, delays: readonly number[], onNoAnswer: () => void = () => {}): Promise<Result<T, E>> {
  let result = await attempt();
  for (const delay of delays) {
    if (result.success || result.error.code !== "no_answer") return result;
    onNoAnswer();
    await new Promise((resolve) => setTimeout(resolve, delay));
    result = await attempt();
  }
  return result;
}
