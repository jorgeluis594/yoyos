import type { Money } from "@shared/money";
import type { SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";

/** The units of a variant are capped at 99: 99 means «99 or more». */
const cappedAt = 99;
export const unitsText = (units: number): string => units >= cappedAt ? `${cappedAt}+` : String(units);

export const unitsInStock = (variants: readonly SaleVariantJson[]): number => variants.reduce((units, { available }) => units + Math.max(0, available), 0);

/** The lowest price of the variants, and whether they all have it. */
export function priceRange(variants: readonly SaleVariantJson[]): Readonly<{ from: Money; same: boolean }> {
  const [first, ...rest] = variants.map(({ unitPrice }) => unitPrice);
  const from = rest.reduce((lowest, price) => price.amount < lowest.amount ? price : lowest, first!);
  return { from, same: rest.every((price) => price.amount === first!.amount) };
}
