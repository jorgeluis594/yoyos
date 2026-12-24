import type { TFunction } from "i18next";
import type { Money } from "@shared/money";
import type { SaveChangesResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import type { ViewNotice } from "@core/src/features/orders/presentation/order-view";
import { applySaveResult, estimate, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { applyRateRecovery, isDiscountRefusal, type SaleOutcome } from "@core/src/features/orders/presentation/new-sale-outcome";

export type { SaveChangesResult } from "@core/src/features/orders/presentation/order-edit-schemas";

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

/** «Cambios guardados.», from the state that was sent and the order core stored. */
export function changesSavedText(sent: OrderViewState, stored: Readonly<{ total: Money; stockDue?: Readonly<{ kind: string }> | null }>,
  context: Readonly<{ t: TFunction; formatMoney: (money: Money) => string }>,
  /** Somebody else saved another part meanwhile: a different total is named without blaming the prices. */
  changedByOthers = false): string {
  const { t, formatMoney } = context;
  const waiting = stored.stockDue?.kind === "waiting";
  const shown = estimate(sent);
  // The estimate is the total the seller saw when saving: core's total can differ when the prices moved meanwhile, and the seller must know the amount to charge.
  const differs = shown.success && shown.data.total.currency === stored.total.currency && shown.data.total.amount !== stored.total.amount;
  if (differs && changedByOthers) return t(waiting ? "orderView.status.changesSavedOthersWaiting" : "orderView.status.changesSavedOthers", { total: formatMoney(stored.total) });
  return differs ? t(waiting ? "orderView.status.changesSavedTotalWaiting" : "orderView.status.changesSavedTotal", { total: formatMoney(stored.total) })
    : t(waiting ? "orderView.status.changesSavedWaiting" : "orderView.status.changesSaved");
}

/** Maps the action's answer to the next state, the status line and the effects. Edits stay on screen unless the save went through. */
export function saveChangesOutcome(state: OrderViewState, result: SaveChangesResult, context: Readonly<{ t: TFunction; formatMoney: (money: Money) => string }>): SaveOutcome {
  const { t, formatMoney } = context;
  const stay = (notice: ViewNotice | null, patch: Partial<SaveOutcome> = {}): SaveOutcome => ({ state, notice, unavailableVariantId: null, focusHeading: false, bumpCatalog: false, check: false, ...patch });
  const alert = (text: string, focus?: string): ViewNotice => ({ kind: "alert", text, focus });
  if ("lost" in result) return result.lost === "offline" ? stay(alert(t("orderView.failure.changesOffline"))) : stay({ kind: "doubt", checking: true }, { check: true });
  if ("applied" in result) {
    const saved = { order: result.order, revisions: result.revisions, lineCatalog: result.lineCatalog, applied: result.applied };
    return stay({ kind: "success", text: changesSavedText(state, result.order, context) },
      { state: applySaveResult(state, saved), focusHeading: true, bumpCatalog: true });
  }
  switch (true) {
    case result.code === "ORDER_CHANGED": return stay({ kind: "conflict" });
    case result.code === "FREE_DELIVERY_LOST": return stay({ kind: "free_delivery_lost", loss: result });
    case isDiscountRefusal(result.code): return stay({ kind: "discount_refused", refusal: { ...result, code: result.code } });
    case result.code === "CUSTOMER_REQUIRED": return stay(alert(t("orderView.customer.requiredNote"), "customer-name"));
    case result.code === "DELIVERY_LOCKED" || result.code === "ORDER_CANCELLED": return stay({ kind: "locked", code: result.code });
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
