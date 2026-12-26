import type { ReactNode } from "react";
import type { Money } from "@shared/money";
import { ListRow } from "@mobile/components/ui/list-row";
import { variantPrice, type PickerProduct } from "@mobile/features/orders/domain/variant-choice";

/** A catalog product as a search shows it; the picker of «Nueva venta» reads them without a photo. */
export type ResultProduct = Omit<PickerProduct, "photoUrl">;

/** The variant with the lowest price now, when a promotion lowers it. */
export function promotedProduct(product: ResultProduct) {
  const [lowest] = product.variants.map(variant => variantPrice({ ...product, photoUrl: null }, variant)).sort((a, b) => a.reduced.amount - b.reduced.amount);
  return lowest && lowest.reduced.amount < lowest.regular.amount ? lowest : null;
}

export type ResultRow = Readonly<{ description?: string; leading?: ReactNode; trailing?: ReactNode }>;

/** The rows of a product search: the name, and what the caller shows of each product. */
export function ProductResults<Product extends ResultProduct>({ products, row, onSelect }: Readonly<{
  products: readonly Product[]; row: (product: Product, promoted: Readonly<{ regular: Money; reduced: Money }> | null) => ResultRow; onSelect: (product: Product) => void }>) {
  return <>{products.map(product => {
    const { description, leading, trailing } = row(product, promotedProduct(product));
    return <ListRow key={product.id} title={product.name} description={description} leading={leading} trailing={trailing} onPress={() => onSelect(product)} />;
  })}</>;
}
