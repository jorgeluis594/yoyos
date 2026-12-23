import { priceLine, type DiscountValue } from "@shared/discounts";
import type { Money } from "@shared/money";
import type { CatalogCard, CatalogPrice, CatalogProduct, ListedCatalogCard } from "@core/src/features/products/domain/catalog-product";

/** What one unit costs with the best of these promotions, by the same engine that prices the order. */
export function promotedUnitPrice(regular: Money, promotions: readonly DiscountValue[]): Money {
  return priceLine({ regularUnitPrice: regular, promotions: promotions.map((value, index) => ({ id: String(index), name: "", value })), manual: null }).unitPrice;
}

/** The lowest price charged among the variants; with a promotion, `regular` is the price of the variant that gives it. */
function catalogPrice(regulars: readonly Money[], promotions: readonly DiscountValue[]): CatalogPrice {
  const priced = regulars.map((regular) => ({ regular, price: promotedUnitPrice(regular, promotions) }))
    .sort((a, b) => a.price.amount - b.price.amount || a.regular.amount - b.regular.amount);
  const lowest = priced[0]!;
  const kind = priced.every(({ price }) => price.amount === lowest.price.amount) ? "single" : "from";
  return { kind, amount: lowest.price, ...lowest.price.amount < lowest.regular.amount ? { regular: lowest.regular } : {} };
}

/** The card the buyer gets: reduced price and nothing else of the variants. */
export const promoteCard = ({ variantPrices, ...card }: ListedCatalogCard, promotions: readonly DiscountValue[]): CatalogCard =>
  ({ ...card, price: catalogPrice(variantPrices, promotions) });

export function promoteProduct(product: CatalogProduct, promotions: readonly DiscountValue[]): CatalogProduct {
  if (!promotions.length) return product;
  return { ...product, price: catalogPrice(product.variants.map((variant) => variant.price), promotions),
    variants: product.variants.map((variant) => ({ ...variant, promotions })) };
}
