import type { HandoverRefusal } from "@core/src/features/orders/domain/team-notice";
import type { ProductId } from "@core/src/features/products/domain/product";

export type HandoverFacts = Readonly<{
  /** A taking of this purchase was already unfinished: its payment or a closed order no longer stop it. */
  alreadyTaking: boolean;
  /** A taking of the order of the purchase already ended. */
  takingEnded: boolean;
  hasClearProduct: boolean;
  hasPayment: boolean;
  orderClosed: boolean;
  /** The first product without stock for what was asked. */
  withoutStock: ProductId | null;
  hasPaymentMethod: boolean;
  hasDeliveryMethod: boolean;
  /** 24 hours have not passed since the buyer's last message. */
  windowOpen: boolean;
}>;

export type HandoverDecision = Readonly<{ kind: "start" }> | Readonly<{ kind: "refuse"; reason: HandoverRefusal; productId: ProductId | null }>;

/**
 * `start` or the first reason that applies, in the order of the product's table. The monthly limit is not one: the first message of a new
 * handover is a real attempt to send.
 */
export function decideHandover(facts: HandoverFacts): HandoverDecision {
  const refuse = (reason: HandoverRefusal, productId: ProductId | null = null): HandoverDecision => ({ kind: "refuse", reason, productId });
  if (!facts.hasClearProduct) return refuse("no_clear_product");
  if (facts.takingEnded) return refuse("order_closed");
  if (!facts.alreadyTaking && facts.hasPayment) return refuse("has_payment");
  if (!facts.alreadyTaking && facts.orderClosed) return refuse("order_closed");
  if (facts.withoutStock) return refuse("no_stock", facts.withoutStock);
  if (!facts.hasPaymentMethod) return refuse("no_payment_method");
  if (!facts.hasDeliveryMethod) return refuse("no_delivery_method");
  if (!facts.windowOpen) return refuse("window_closed");
  return { kind: "start" };
}
