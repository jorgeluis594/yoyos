import type { VariantPricing } from "@shared/volume-prices";
import type { ProductId } from "@core/src/features/products/domain/product";

/** What a product costs now, for who prices something over it. `variants` are the sellable ones, in saved order. */
export type PricedProduct = Readonly<{
  id: ProductId;
  name: string;
  hidden: boolean;
  /** False when the product or all its variants stopped being sellable. */
  sellable: boolean;
  variants: readonly (VariantPricing & Readonly<{ label: string }>)[];
}>;
