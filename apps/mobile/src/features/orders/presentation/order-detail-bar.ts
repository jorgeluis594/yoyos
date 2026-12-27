import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { Money } from "@shared/money";
import { orderFulfillmentBlock } from "@shared/orders-fulfillment";

type Order = OrderAggregateResponse;
export type FulfillmentOperation = "ship" | "deliver";
/** The reasons the next step shows while it is blocked; other blocks hide the step. */
export type NextStepReason = "PAYMENT_REQUIRED" | "STOCK_WAITING";

/** The one next delivery transition, with the reason it is blocked; null when there is none to offer. */
export type NextStep = Readonly<{ operation: FulfillmentOperation; reason: NextStepReason | null }>;

export function nextStep(order: Order): NextStep | null {
  if (order.cancelled) return null;
  const operation: FulfillmentOperation | null = order.deliveryStatus === "pending" ? (order.delivery?.method === "store" ? "deliver" : "ship")
    : order.deliveryStatus === "shipped" ? "deliver" : null;
  if (!operation) return null;
  const block = orderFulfillmentBlock(order, operation);
  if (!block) return { operation, reason: null };
  return block.code === "PAYMENT_REQUIRED" || block.code === "STOCK_WAITING" ? { operation, reason: block.code } : null;
}

/** What the fixed bar shows next to its action: the amount and the word for it. */
export type BarAmount = Readonly<{ label: "toReview" | "toCollect" | "paid"; amount: Money }>;

export type DetailBarAction =
  | Readonly<{ kind: "review"; paymentId: string; amount: BarAmount }>
  | Readonly<{ kind: "fulfill"; operation: FulfillmentOperation; enabled: boolean; amount: BarAmount }>
  | Readonly<{ kind: "collect"; firstPayment: boolean; amount: BarAmount }>;

/**
 * The one primary action of the fixed bar, first match: the oldest reported payment, the next delivery step when allowed,
 * collecting the balance, or the next step disabled while it is blocked. Completed and cancelled orders have none.
 */
export function detailBarAction(order: Order): DetailBarAction | null {
  if (order.cancelled || order.status !== "active") return null;
  const balance = order.balanceDue;
  const oldest = order.payments.flatMap(payment => payment.status === "reported" ? [payment] : [])
    .sort((a, b) => a.data.reportedAt.localeCompare(b.data.reportedAt))[0];
  // A report carries no amount until it is reviewed: the bar names what is left to collect.
  if (oldest) return { kind: "review", paymentId: oldest.id, amount: { label: "toReview", amount: balance } };
  const next = nextStep(order);
  const standing: BarAmount = balance.amount > 0 ? { label: "toCollect", amount: balance } : { label: "paid", amount: order.paidAmount };
  if (next && next.reason === null) return { kind: "fulfill", operation: next.operation, enabled: true, amount: standing };
  if (balance.amount > 0) return { kind: "collect", firstPayment: order.paidAmount.amount <= 0, amount: standing };
  if (next) return { kind: "fulfill", operation: next.operation, enabled: false, amount: standing };
  return null;
}

/** The buttons under the header: the order's document when there is one, the link otherwise. `print` is the label. */
export type LinkButton = "print" | "ticket" | "send" | "copy" | "share";
export type OrderDocument = "ticket" | "label" | null;

/** Two buttons: the document + Enviar enlace (or Copiar without a sendable contact); else Enviar + Copiar (or Copiar + Compartir). */
export function linkButtons(document: OrderDocument, canSend: boolean): readonly [LinkButton, LinkButton] {
  if (document) return [documentButton(document), canSend ? "send" : "copy"];
  return canSend ? ["send", "copy"] : ["copy", "share"];
}

export function documentButton(document: Exclude<OrderDocument, null>): LinkButton {
  return document === "ticket" ? "ticket" : "print";
}

/** The link actions the ⋮ menu adds: the ones not already on screen, then **Abrir enlace**. */
export function linkMenuActions(shown: readonly LinkButton[]): readonly ("copy" | "share" | "open")[] {
  return [...(shown.includes("copy") ? [] : ["copy" as const]), ...(shown.includes("share") ? [] : ["share" as const]), "open"];
}
