/**
 * The two versions of the sale prices. A client that reads discounts gets the regular prices and the promotions, and runs the engine.
 * An installed app gets each price already reduced, one by one with the same engine, so its estimate equals what core charges.
 */
import { priceLine, type Promotion } from "@shared/discounts";
import type { Currency } from "@shared/money";
import type { SaleVariantPrices } from "@core/src/features/orders/application/read-sale-prices";

const charged = (amount: number, currency: Currency, promotions: readonly Promotion[]) =>
  priceLine({ regularUnitPrice: { amount, currency }, promotions, manual: null }).unitPrice.amount;

type CatalogProduct = Readonly<{ currency: string; promotions: readonly Promotion[];
  variants: readonly Readonly<{ price: number; volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: number }>[] }>[] }>;

export function toSaleCatalogJson(products: readonly CatalogProduct[], readsDiscounts: boolean) {
  if (readsDiscounts) return products;
  return products.map(({ promotions, ...product }) => ({ ...product, variants: product.variants.map((variant) => ({ ...variant,
    price: charged(variant.price, product.currency as Currency, promotions),
    volumePrices: variant.volumePrices.map((tier) => ({ ...tier, unitPrice: charged(tier.unitPrice, product.currency as Currency, promotions) })) })) }));
}

export function toVariantPricesJson(prices: readonly SaleVariantPrices[], readsDiscounts: boolean) {
  return prices.map(({ variantId, salePrice, volumePrices, promotions }) => {
    if (readsDiscounts) return { variantId, salePrice, volumePrices, promotions };
    const reduced = (price: Readonly<{ amount: number; currency: Currency }>) => ({ amount: charged(price.amount, price.currency, promotions), currency: price.currency });
    return { variantId, salePrice: reduced(salePrice), volumePrices: volumePrices.map((tier) => ({ ...tier, unitPrice: reduced(tier.unitPrice) })) };
  });
}
