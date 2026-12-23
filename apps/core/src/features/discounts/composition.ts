import { readActiveFreeDeliveries, readActivePromotions, readSellerDiscountCap } from "@core/src/features/discounts/infrastructure/active-discounts";
import type { ProductId } from "@core/src/features/products/domain/product";

export type { ActiveDiscountsError } from "@core/src/features/discounts/infrastructure/active-discounts";

/**
 * What other features read of discounts. Each call needs the company context (withTenantIsolation); inside
 * withinTransaction it joins the open transaction.
 */
export const discountCapabilities = {
  activePromotions: (productIds: readonly ProductId[]) => readActivePromotions(productIds),
  activeFreeDeliveries: () => readActiveFreeDeliveries(),
  sellerDiscountCap: () => readSellerDiscountCap(),
};
