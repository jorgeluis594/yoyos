import type { ReplyProductState } from "@core/src/features/orders/application/read-reply-state";

export const maxListedValues = 20;

export type OpenOptions =
  | Readonly<{ kind: "ask"; options: readonly Readonly<{ name: string; values: readonly string[] }>[] }>
  /** What fits what is known is sold, but not in the units asked. */
  | Readonly<{ kind: "without_stock" }>
  /** Nothing to ask: no option is missing, or nothing on sale fits what is known. */
  | Readonly<{ kind: "none" }>;

const comparable = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

export function missingOptions(product: ReplyProductState, known: Readonly<Record<string, string>>) {
  const names = new Set(Object.keys(known).map(comparable));
  return product.options.filter((option) => !names.has(comparable(option.name)));
}

/**
 * What to ask of a product that lacks options, offering only values of variants that fit what is known and have the units asked. Every missing
 * option is asked at once when each combination of the offered values has stock; otherwise the first one, so no offered value is refused later.
 */
export function openOptions(product: ReplyProductState, known: Readonly<Record<string, string>>, quantity: number): OpenOptions {
  const missing = missingOptions(product, known);
  if (missing.length === 0) return { kind: "none" };
  const stated = new Map(Object.entries(known).map(([name, value]) => [comparable(name), comparable(value)]));
  const valuesOf = (attributes: Readonly<Record<string, string>>) => new Map(Object.entries(attributes).map(([name, value]) => [comparable(name), comparable(value)]));
  const sold = product.variants.map((variant) => ({ stock: variant.stock, values: valuesOf(variant.attributes) }))
    .filter((variant) => [...stated].every(([name, value]) => variant.values.get(name) === value));
  if (sold.length === 0) return { kind: "none" };
  const stocked = sold.filter((variant) => variant.stock >= quantity);
  if (stocked.length === 0) return { kind: "without_stock" };
  const offered = missing.map((option) => ({ name: option.name,
    values: option.values.filter((value) => stocked.some((variant) => variant.values.get(comparable(option.name)) === comparable(value))) }));
  if (offered.some((option) => option.values.length === 0)) return { kind: "none" };
  const combinations = new Set(stocked.map((variant) => JSON.stringify(offered.map((option) => variant.values.get(comparable(option.name))))));
  const all = combinations.size === offered.reduce((total, option) => total * option.values.length, 1);
  return { kind: "ask", options: (all ? offered : offered.slice(0, 1)).map((option) => ({ name: option.name, values: option.values.length > maxListedValues ? [] : option.values })) };
}
