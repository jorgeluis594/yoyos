import type { TFunction } from "i18next";
import { z } from "zod";
import { moneySchema } from "@shared/contracts/money";
import type { Money } from "@shared/money";
import type { ViewNotice } from "@core/src/features/orders/presentation/order-view";
import type { DeliveryFields, OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import type { DiscountRefusal } from "@core/src/features/orders/presentation/discount-refusal-dialog";
import type { DiscountRefusalDetails } from "@core/src/features/orders/presentation/order-edit-schemas";

/** What «Nueva venta» gets back from its action: a known refusal of core, or the lost answer of the client action. */
export type SaleActionResult =
  | Readonly<{ code: string; error: string; currentPrice?: Money; variantId?: string;
    /** The order written in the chat while its sale was filled (`CHAT_ORDER_CREATED`). */
    orderId?: string; number?: number }> & DiscountRefusalDetails
  | Readonly<{ lost: "offline" | "in-doubt" }>;

/** What the screen shows and does after a refused or lost save; the draft itself stays as the seller left it, except for the delivery rate. */
export type SaleOutcome = Readonly<{
  notice: ViewNotice | null;
  unavailableVariantId: string | null;
  /** The payments do not cover «Marcar como entregado al guardar». */
  coverRequired: boolean;
  /** The quoted price changed, or the rate is gone: the delivery card must have the seller review the rate. */
  rate: "keep" | "clear" | Readonly<{ price: Money }>;
  /** The lost answer must be checked by reading the order. */
  check: boolean;
}>;

export const isDiscountRefusal = (code: string): code is DiscountRefusal["code"] =>
  code === "DISCOUNTS_COVER_PRODUCTS" || code === "SELLER_DISCOUNT_LIMIT" || code === "INVALID_DISCOUNT";

const rateGone = ["RATE_UNAVAILABLE", "DELIVERY_UNAVAILABLE", "DELIVERY_METHOD_DISABLED", "INVALID_DISTRICT"];

const outcome = (patch: Partial<SaleOutcome>): SaleOutcome => ({ notice: null, unavailableVariantId: null, coverRequired: false, rate: "keep", check: false, ...patch });

/** Maps the action's answer to the status line, the marks and the rate recovery. */
export function saleOutcome(result: SaleActionResult, context: Readonly<{ t: TFunction; formatMoney: (money: Money) => string; orderPath: string; branchName?: string }>): SaleOutcome {
  const { t, formatMoney, orderPath, branchName = "" } = context;
  const alert = (text: string, focus?: string, link?: Readonly<{ to: string; label: string }>): ViewNotice => ({ kind: "alert", text, focus, link });
  if ("lost" in result) return result.lost === "offline"
    ? outcome({ notice: alert(t("orderView.failure.saleOffline")) })
    : outcome({ notice: { kind: "doubt", checking: true }, check: true });
  switch (true) {
    case isDiscountRefusal(result.code): return outcome({ notice: { kind: "discount_refused", refusal: { ...result, code: result.code } } });
    case result.code === "VARIANT_NOT_FOUND" && result.variantId !== undefined:
      return outcome({ unavailableVariantId: result.variantId ?? null, notice: { kind: "alert", text: t("orders.variantMissing"), focus: `order-line-${result.variantId}` } });
    case result.code === "CHAT_ORDER_CREATED" && result.orderId !== undefined && result.number !== undefined:
      return outcome({ notice: { kind: "chat_order_created", number: result.number, to: orderPath.replace(/[^/]+$/, result.orderId) } });
    case result.code === "CHAT_NOT_FOUND": return outcome({ notice: alert(t("orderView.failure.chatNotFound")) });
    case result.code === "INSUFFICIENT_STOCK": return outcome({ notice: alert(t("orderView.delivery.noStock"), "order-delivery-deliverImmediately") });
    case result.code === "PAYMENT_REQUIRED": return outcome({ coverRequired: true, notice: alert(t("orderView.delivery.coverPayments"), "order-delivery-deliverImmediately") });
    case result.code === "TOTAL_CHANGED" && result.currentPrice !== undefined:
      return outcome({ rate: { price: result.currentPrice }, notice: alert(t("orderView.delivery.priceChanged", { amount: formatMoney(result.currentPrice) }), "order-delivery-rateId") });
    case rateGone.includes(result.code): return outcome({ rate: "clear", notice: alert(t("orderView.delivery.unavailable"), "order-delivery-rateId") });
    case result.code === "ORDER_ALREADY_EXISTS": return outcome({ notice: alert(t("orders.alreadyExists"), undefined, { to: orderPath, label: t("orderView.header.viewSale") }) });
    case result.code === "PAYMENT_EXCEEDS_BALANCE": return outcome({ notice: alert(t("orders.saleExceedsTotal"), "order-payments") });
    case result.code === "PAYMENT_METHOD_NOT_FOUND": return outcome({ notice: alert(t("paymentChoice.notFound"), "order-payments") });
    case result.code === "BRANCH_NOT_ALLOWED": return outcome({ notice: alert(t("saleBranch.noLonger", { branch: branchName })) });
    case result.code === "BRANCH_REQUIRED": return outcome({ notice: alert(t("saleBranch.choose")) });
    case result.code === "CURRENCY_MISMATCH": return outcome({ notice: alert(t("orders.currencyMismatch")) });
    case result.code === "PERSISTENCE_UNAVAILABLE": return outcome({ notice: alert(t("orders.saveError")) });
    default: return outcome({ notice: alert(t("orders.invalidOrder")) });
  }
}

/**
 * Applies the rate recovery to the draft. A quotation rate is a frozen snapshot: after a changed price (or a vanished rate) the old rate id can never save again,
 * so the rate is cleared and the place fields quote again; the seller picks the rate with the current price on screen, without choosing the district again.
 */
export function applyRateRecovery(state: OrderViewState, rate: SaleOutcome["rate"]): OrderViewState {
  if (rate === "keep" || state.draft.delivery.tab === "none") return state;
  const { delivery } = state.draft;
  const fields: DeliveryFields = { ...delivery.fields, optionId: "", courierId: null, rateId: "", agencyId: "", ratePrice: undefined };
  const dayOption = delivery.dayOption ?? (delivery.tab === "store" ? "store" : delivery.fields.optionId);
  return { ...state, quoteEpoch: (state.quoteEpoch ?? 0) + 1, draft: { ...state.draft, delivery: { ...delivery, fields, dayOption } } };
}

const savedMarkKey = "order-view-saved";

const saleSavedSchema = z.strictObject({ orderId: z.string(), shownTotal: moneySchema.nullable() });

/**
 * A new sale that was saved lands on the saved view, which announces «Venta guardada.»: the mark survives the navigation, which can be the action's own redirect.
 * It carries the total the seller saw when saving (null when the screen had none), so the view can say that core stored another one.
 */
export function markSaleSaved(orderId: string, shownTotal: Money | null): void {
  try { sessionStorage.setItem(savedMarkKey, JSON.stringify({ orderId, shownTotal })); } catch { /* storage is optional: the view then only skips the announcement */ }
}

/** The mark of this order's own **Guardar venta**; null for any other visit, an unreadable mark included. */
export function readSaleSaved(orderId: string): Readonly<{ shownTotal: Money | null }> | null {
  try {
    const mark = saleSavedSchema.safeParse(JSON.parse(sessionStorage.getItem(savedMarkKey) ?? "null"));
    return mark.success && mark.data.orderId === orderId ? { shownTotal: mark.data.shownTotal } : null;
  } catch { return null; }
}

/** The saved view consumed the mark: a later visit to the same order is an ordinary one. */
export function clearSaleSaved(orderId: string): void {
  try { if (readSaleSaved(orderId)) sessionStorage.removeItem(savedMarkKey); } catch { /* nothing to clear */ }
}

/** «Venta guardada.», naming the stored total when it is not the one the seller saw: that is the amount to charge. */
export function saleSavedText(shownTotal: Money | null, storedTotal: Money, context: Readonly<{ t: TFunction; formatMoney: (money: Money) => string }>): string {
  const { t, formatMoney } = context;
  const saved = t("orderView.status.saved");
  return shownTotal && shownTotal.currency === storedTotal.currency && shownTotal.amount !== storedTotal.amount
    ? `${saved} ${t("orderReview.storedTotal", { total: formatMoney(storedTotal) })}` : saved;
}
