import type { QueryClient } from "@tanstack/react-query";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { cancelOrderResponseSchema, orderAggregateSchema, type OrderAggregateResponse } from "@shared/contracts/orders";
import type { CancelOrderError } from "@core/src/features/orders/application/cancel-order";
import { RequestError, requestJson } from "@core/app/lib/request";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";

export type CancelOrderActionError = CancelOrderError | Readonly<{ code: "INVALID_INPUT" | "INTERNAL_ERROR"; message: string }>;
export type CancellationClientResult = Readonly<{ operation: "cancellation"; orderId: string; outcome:
  | Readonly<{ kind: "confirmed"; order: OrderAggregateResponse; refreshFailed?: boolean }>
  | Readonly<{ kind: "failed"; error: CancelOrderActionError; order?: OrderAggregateResponse; refreshFailed?: boolean }>
  | Readonly<{ kind: "uncertain"; cause: CancelOrderActionError }>
}>;
export type CancellationUiState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" | "verifying"; orderId: string }>
  | Readonly<{ kind: "failed"; error: CancelOrderActionError }>
  | Readonly<{ kind: "uncertain"; orderId: string; cause: CancelOrderActionError }>;

const orderOf = (id: string) => orderAggregateSchema.refine((order) => order.id === id
  && ((!order.cancelled && order.status !== "cancelled") || cancelOrderResponseSchema.safeParse(order).success));

/** One read of the order to verify a save that just ended. Each `check` has its own key: it never joins a read that started before. */
export const readOrderCheck = (queryClient: QueryClient, id: string, check: string): Promise<Result<OrderAggregateResponse, CancelOrderActionError>> =>
  queryClient.fetchQuery({ queryKey: ["orders", id, "aggregate", check],
    queryFn: ({ signal }) => requestJson(`/api/orders/${encodeURIComponent(id)}/aggregate`, orderOf(id), { signal, headers: discountHeaders }) })
    .then(ok, (error: unknown) => err(error instanceof RequestError && error.status === 404
      ? { code: "ORDER_NOT_FOUND" as const, message: "Order unavailable" } : { code: "INTERNAL_ERROR" as const, message: "Unable to read order" }));

/** What the order read after a cancellation says about it. */
export function verifyCancellation(id: string, cause: CancelOrderActionError, found: Result<OrderAggregateResponse, CancelOrderActionError>): CancellationClientResult {
  if (!found.success) return { operation: "cancellation", orderId: id, outcome: found.error.code === "ORDER_NOT_FOUND"
    ? { kind: "failed", error: found.error } : cause.code === "INVALID_TRANSITION"
      ? { kind: "failed", error: cause, refreshFailed: true } : { kind: "uncertain", cause: found.error } };
  if (found.data.cancelled) return { operation: "cancellation", orderId: id, outcome: { kind: "confirmed", order: found.data } };
  return { operation: "cancellation", orderId: id, outcome: { kind: "failed", order: found.data, error: found.data.deliveryStatus !== "pending"
    ? { code: "INVALID_TRANSITION", message: "Order was dispatched" } : cause } };
}

export const cancellationMessage = {
  INVALID_INPUT: "invalid", ORDER_NOT_FOUND: "missing", INVALID_TRANSITION: "conflict", INVALID_ORDER: "inconsistent",
  INVALID_PAYMENT: "inconsistent", CURRENCY_MISMATCH: "inconsistent", PERSISTENCE_UNAVAILABLE: "retry", INTERNAL_ERROR: "retry",
} satisfies Record<CancelOrderActionError["code"], "invalid" | "missing" | "conflict" | "inconsistent" | "retry">;
