/**
 * What other features read of discounts, apart from the management use cases of `composition.ts`: those reach the products and the delivery
 * settings, which would close a dependency cycle with a feature that only needs these reads.
 */
import type { ProductId } from "@core/src/features/products/domain/product";
import { readActiveFreeDeliveries, readActivePromotions, readSellerDiscountCap } from "@core/src/features/discounts/infrastructure/active-discounts";

export type { ActiveDiscountsError } from "@core/src/features/discounts/infrastructure/active-discounts";

/** Each call needs the company context (withTenantIsolation); inside withinTransaction it joins the open transaction. */
export const discountCapabilities = {
  activePromotions: (productIds: readonly ProductId[]) => readActivePromotions(productIds),
  activeFreeDeliveries: () => readActiveFreeDeliveries(),
  sellerDiscountCap: () => readSellerDiscountCap(),
};
