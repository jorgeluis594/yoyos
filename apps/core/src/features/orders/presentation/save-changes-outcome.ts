import type { TFunction } from "i18next";
import type { Money } from "@shared/money";
import type { OrderPart } from "@core/src/features/orders/domain/order-edit";
import type { EditOrderResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import type { ViewNotice } from "@core/src/features/orders/presentation/order-view";
import { applySaveResult, estimate, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { applyRateRecovery, type SaleOutcome } from "@core/src/features/orders/presentation/new-sale-outcome";

/** What the `save_changes` action answers: the saved order, a known refusal of core, or the lost answer of the client action. */
export type SaveChangesResult =
  | Readonly<{ operation: "save_changes" }> & EditOrderResult
  | Readonly<{ operation: "save_changes"; code: string; parts?: readonly OrderPart[]; variantId?: string; currentPrice?: Money }>
  | Readonly<{ operation: "save_changes"; lost: "offline" | "in-doubt" }>;

/** What the screen shows and does after **Guardar cambios**: the next state and the effects the route applies. */
export type SaveOutcome = Readonly<{
  state: OrderViewState;
  notice: ViewNotice | null;
  unavailableVariantId: string | null;
  /** After a save, focus goes to the page heading. */
  focusHeading: boolean;
  /** The picker's cached searches are stale: the stock changed. */
  bumpCatalog: boolean;
  /** The lost answer must be checked by reading the order. */
  check: boolean;
}>;

const rateGone = ["RATE_UNAVAILABLE", "DELIVERY_UNAVAILABLE", "DELIVERY_METHOD_DISABLED", "INVALID_DISTRICT"];

/** Maps the action's answer to the next state, the status line and the effects. Edits stay on screen unless the save went through. */
export function saveChangesOutcome(state: OrderViewState, result: SaveChangesResult, context: Readonly<{ t: TFunction; formatMoney: (money: Money) => string }>): SaveOutcome {
  const { t, formatMoney } = context;
  const stay = (notice: ViewNotice | null, patch: Partial<SaveOutcome> = {}): SaveOutcome => ({ state, notice, unavailableVariantId: null, focusHeading: false, bumpCatalog: false, check: false, ...patch });
  const alert = (text: string, focus?: string): ViewNotice => ({ kind: "alert", text, focus });
  if ("lost" in result) return result.lost === "offline" ? stay(alert(t("orderView.failure.changesOffline"))) : stay({ kind: "doubt", checking: true }, { check: true });
  if ("applied" in result) {
    const saved = { order: result.order, revisions: result.revisions, lineCatalog: result.lineCatalog, applied: result.applied };
    const waiting = result.order.stockDue?.kind === "waiting";
    const shown = estimate(state);
    // The estimate is the total the seller saw when saving: core's total can differ when the prices moved meanwhile, and the seller must know the amount to charge.
    const differs = shown.success && shown.data.total.currency === result.order.total.currency && shown.data.total.amount !== result.order.total.amount;
    const text = differs ? t(waiting ? "orderView.status.changesSavedTotalWaiting" : "orderView.status.changesSavedTotal", { total: formatMoney(result.order.total) })
      : t(waiting ? "orderView.status.changesSavedWaiting" : "orderView.status.changesSaved");
    return stay({ kind: "success", text },
      { state: applySaveResult(state, saved), focusHeading: true, bumpCatalog: true });
  }
  switch (true) {
    case result.code === "ORDER_CHANGED": return stay({ kind: "conflict" });
    case result.code === "CUSTOMER_REQUIRED": return stay(alert(t("orderView.customer.requiredNote"), "customer-name"));
    case result.code === "DELIVERY_LOCKED" || result.code === "ORDER_CANCELLED" || result.code === "ORDER_HAS_RECEIPT": return stay({ kind: "locked", code: result.code });
    case result.code === "VARIANT_NOT_FOUND" && result.variantId !== undefined: {
      const variantId = result.variantId;
      const saved = state.base?.items.saved.some((line) => line.variantId === variantId) ?? false;
      return stay(alert(t(saved ? "orderView.products.deactivated" : "orders.variantMissing"), `order-line-${variantId}`), { unavailableVariantId: variantId });
    }
    case result.code === "TOTAL_CHANGED" && result.currentPrice !== undefined:
      return stay(alert(t("orderView.delivery.priceChanged", { amount: formatMoney(result.currentPrice) }), "order-delivery-rateId"), { state: applyRateRecovery(state, { price: result.currentPrice } satisfies SaleOutcome["rate"]) });
    case rateGone.includes(result.code): return stay(alert(t("orderView.delivery.unavailable"), "order-delivery-rateId"), { state: applyRateRecovery(state, "clear") });
    case result.code === "PERSISTENCE_UNAVAILABLE" || result.code === "SERVICE_UNAVAILABLE": return stay(alert(t("orderView.failure.changesOffline")));
    case result.code === "ORDER_NOT_FOUND": return stay(alert(t("orders.missing")));
    default: return stay(alert(t("orders.invalidOrder")));
  }
}
