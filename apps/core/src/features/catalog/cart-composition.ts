import { ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { DiscountValue } from "@shared/discounts";
import { orders, type CompanyId, type OrderId } from "@core/src/features/orders";
import { products } from "@core/src/features/products/composition";
import { withMainStock } from "@core/src/features/branches/composition";
import { discountCapabilities } from "@core/src/features/discounts/reads-composition";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { cartFreeDelivery, type CartFreeDelivery } from "@core/src/features/catalog/domain/cart-free-delivery";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { continueToCheckout, type ContinueToCheckoutInput } from "@core/src/features/catalog/application/continue-to-checkout";
import { checkCartOrder } from "@core/src/features/catalog/application/check-cart-order";
import type { PublishedStorefront } from "@core/src/features/catalog/application/resolve-storefront";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

export type { CartFreeDelivery };

/** What the cart shows for a variant: never SKU, cost or the exact stock. Missing variants are no longer available. */
export type CartVariant = Readonly<{ variantId: string; productId: string; productName: string; attributes: Readonly<Record<string, string>>;
  price: Money; maxQuantity: number; imageUrl: string | null;
  /** The values of the promotions active today, without name or dates; `price` and the tiers are regular. */
  promotions: readonly DiscountValue[];
  /** Prices from a minimum quantity, ascending. Only the cart resolves with them; no catalog page shows them. */
  volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: Money }>[] }>;

async function refreshCart(companyId: CompanyId, variantIds: readonly VariantId[]) {
  return withTenantIsolation(companyId, async () => {
    const found = await withMainStock(({ scope }) => products.findOfferedVariants(scope, variantIds));
    if (!found.success) return found;
    // Without the promotions the cart would show regular prices as the ones charged, so their failure is the refresh's.
    const promotions = await discountCapabilities.activePromotions([...new Set(found.data.map((variant) => variant.productId as ProductId))]);
    if (!promotions.success) return promotions;
    // One lookup for every distinct photo; a photo is decorative in the cart, so an unreadable one falls back to the product initial.
    const images = await products.resolveListImages([...new Set(found.data.flatMap((variant) => variant.imageId ? [variant.imageId as ImageId] : []))]);
    const variants = found.data.map((variant): CartVariant => ({ variantId: variant.variantId, productId: variant.productId, productName: variant.productName,
      attributes: variant.variantAttributes, price: variant.unitPrice, maxQuantity: variant.available,
      imageUrl: variant.imageId ? images.get(variant.imageId as ImageId) ?? null : null,
      promotions: promotions.data.get(variant.productId as ProductId)?.map((promotion) => promotion.value) ?? [],
      volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice })) }));
    return ok({ variants, freeDelivery: await freeDeliveryOf(companyId) });
  });
}

/** The free delivery line is only a hint: when it cannot be read (already logged) the cart says nothing and keeps its prices. */
async function freeDeliveryOf(companyId: CompanyId): Promise<CartFreeDelivery | null> {
  const active = await discountCapabilities.activeFreeDeliveries();
  if (!active.success || !active.data.length) return null;
  const delivery = await deliverySettings.getOfferedDelivery(companyId);
  return delivery.success ? cartFreeDelivery(active.data, delivery.data) : null;
}

export const catalogCart = {
  /** The caller holds a published storefront; a catalog hidden since is the product's accepted window. */
  refresh: (storefront: PublishedStorefront, variantIds: readonly VariantId[]) => refreshCart(storefront.companyId, variantIds),
  continueToCheckout: (input: ContinueToCheckoutInput, storefront: PublishedStorefront) =>
    withTenantIsolation(storefront.companyId, () => continueToCheckout(input, { companyId: storefront.companyId },
      { readPublished: async () => ok(true), createCatalogOrder: orders.createCatalogOrder })),
  checkOrder: (orderId: OrderId, storefront: PublishedStorefront) =>
    checkCartOrder({ orderId }, { companyId: storefront.companyId }, { readCatalogOrderConfirmation: orders.readCatalogOrderConfirmation }),
  /** A published storefront always has its subdomain, so the link is built without a query and on the host the cart is on. */
  checkoutUrl: (storefront: PublishedStorefront, orderId: OrderId) => orders.checkoutUrlFor(storefront.subdomain, orderId),
};
