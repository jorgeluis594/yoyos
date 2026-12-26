import type { CatalogProductJson, SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";

type Option = CatalogProductJson["options"][number];
export type OptionTable = Readonly<{
  /** From the third option on, the first ones are chosen before the table. */
  steps: readonly (Option & Readonly<{ chosen: string }>)[];
  /** Absent with a single option: its values are a row of buttons. */
  columns: Option | null;
  rows: Option;
  /** `null` when that combination does not exist, which is not the same as being sold out. */
  variantAt: (row: string, column: string | null) => SaleVariantJson | null;
}>;

const longest = (option: Option) => Math.max(...option.values.map((value) => value.length));
const used = (option: Option, variants: readonly SaleVariantJson[]): Option =>
  ({ ...option, values: option.values.filter((value) => variants.some((variant) => variant.variantAttributes[option.name] === value)) });

/** How the variants of a product are laid out to add one with a tap. `chosen` holds what was picked for the first options. */
export function optionTable({ options, variants }: Pick<CatalogProductJson, "options" | "variants">, chosen: Readonly<Record<string, string>> = {}): OptionTable | null {
  const inTable = options.slice(-2);
  const steps: (Option & { chosen: string })[] = [];
  let left: readonly SaleVariantJson[] = variants;
  for (const option of options.slice(0, -2)) {
    const offered = used(option, left);
    const value = offered.values.find((item) => item === chosen[option.name]) ?? offered.values[0];
    if (value === undefined) return null;
    steps.push({ ...offered, chosen: value });
    left = left.filter((variant) => variant.variantAttributes[option.name] === value);
  }
  const [first, second] = inTable.map((option) => used(option, left));
  if (!first || first.values.length === 0) return null;
  if (!second) return { steps, columns: null, rows: first, variantAt: (row) => left.find((variant) => variant.variantAttributes[first.name] === row) ?? null };
  // Short values, such as sizes, go across; long ones, such as colors, go down.
  const [columns, rows] = longest(first) < longest(second) ? [first, second] : [second, first];
  return { steps, columns, rows, variantAt: (row, column) =>
    left.find((variant) => variant.variantAttributes[rows.name] === row && variant.variantAttributes[columns.name] === column) ?? null };
}
