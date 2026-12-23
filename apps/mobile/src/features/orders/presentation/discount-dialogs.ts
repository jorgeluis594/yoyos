/** The questions a save refused because of the discounts asks. */
import type { TFunction } from "i18next";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import type { FreeDeliveryLoss, SellerDiscountLimit } from "@mobile/features/orders/domain/order-discounts";
import { discountRefusalText, freeDeliveryLossText, type FormatMoney } from "@mobile/features/orders/presentation/discount-model";

/** Offers to take every discount given by hand out of what is being saved; nothing is saved by it. */
export function askDiscountRefusal(code: "DISCOUNTS_COVER_PRODUCTS" | "SELLER_DISCOUNT_LIMIT", limit: SellerDiscountLimit | undefined,
  t: TFunction, format: FormatMoney, onRemove: () => void) {
  const { title, text } = discountRefusalText(code, limit, t, format);
  showConfirmation({ title, description: text, confirmLabel: t("orderDiscounts.removeAll"), cancelLabel: t("orderDiscounts.back"), onConfirm: onRemove });
}

export function askFreeDeliveryLoss(loss: FreeDeliveryLoss, documentLive: boolean, t: TFunction, format: FormatMoney,
  onAccept: () => void, onBack: () => void) {
  const { title, text, accept } = freeDeliveryLossText(loss, documentLive, t, format);
  showConfirmation({ title, description: text, confirmLabel: accept, cancelLabel: t("orderDiscounts.back"), onConfirm: onAccept, onCancel: onBack });
}
