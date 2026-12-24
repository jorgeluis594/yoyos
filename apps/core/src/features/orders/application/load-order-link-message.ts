import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderReviewProjection } from "@core/src/features/orders/domain/order-review";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { CheckoutUrlError } from "@core/src/features/orders/application/checkout-url";

export type LoadOrderLinkMessageInput = Readonly<{ orderId: OrderId }>;
export type LoadOrderLinkMessageError = Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** What the order's link message says, before its text: the template is of the presentation. */
export type OrderLinkState =
  | Readonly<{ kind: "ready"; number: number; url: string; reviewDue: boolean }>
  | Readonly<{ kind: "cancelled"; number: number }>
  | Readonly<{ kind: "store_link_required"; number: number }>;

type LinkOrder = Pick<OrderAggregate, "number" | "cancelled" | "checkoutEnabledAt">;

export type LoadOrderLinkMessageDependencies = Readonly<{
  findOrder: (id: OrderId, companyId: CompanyId) => Promise<Result<LinkOrder | null, LoadOrderLinkMessageError>>;
  loadOrderReview: (input: LoadOrderLinkMessageInput, access: OrderAccess) => Promise<Result<Pick<OrderReviewProjection, "status">, LoadOrderLinkMessageError>>;
  checkoutUrl: (companyId: CompanyId, orderId: OrderId) => Promise<Result<string, CheckoutUrlError | LoadOrderLinkMessageError>>;
}>;

/** A read with no write and no lock: the order and its review may come from two snapshots, and the next read checks again. */
export async function loadOrderLinkMessage(input: LoadOrderLinkMessageInput, access: OrderAccess, deps: LoadOrderLinkMessageDependencies): Promise<Result<OrderLinkState, LoadOrderLinkMessageError>> {
  const found = await deps.findOrder(input.orderId, access.companyId);
  if (!found.success) return found;
  const order = found.data;
  if (!order || order.checkoutEnabledAt === null) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
  if (order.cancelled) return ok({ kind: "cancelled", number: order.number });
  const url = await deps.checkoutUrl(access.companyId, input.orderId);
  if (!url.success) return url.error.code === "SUBDOMAIN_REQUIRED" ? ok({ kind: "store_link_required", number: order.number }) : err(url.error);
  // Last: it also reads variants, product names and quotes.
  const review = await deps.loadOrderReview(input, access);
  if (!review.success) return review;
  const { entry, toReview } = review.data.status;
  return ok({ kind: "ready", number: order.number, url: url.data, reviewDue: entry === "link" && toReview });
}
