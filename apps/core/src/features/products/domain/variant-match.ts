import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { matchKeyOf } from "@core/src/features/products/domain/product-search";
import type { OptionId, OptionValueId, Product, ProductVariant } from "@core/src/features/products/domain/product";

export type VariantMatchError = Readonly<{ code: "VARIANT_NOT_FOUND" | "VARIANT_AMBIGUOUS"; message: string }>;

type Pick = Readonly<{ optionId: OptionId; valueId: OptionValueId }>;

/** Case, accents and repeated spaces do not tell two spellings apart. */
const key = (text: string) => matchKeyOf(text).replace(/\s+/g, " ");

/** Where a part of the text can point: «valor» in every option that has it, «Opción: valor» only in that option. */
function candidatesOf(product: Product, part: string): readonly Pick[] {
  const colon = part.indexOf(":");
  const optionKey = colon < 0 ? null : key(part.slice(0, colon));
  const valueKey = key(colon < 0 ? part : part.slice(colon + 1));
  return product.options.flatMap((option) => optionKey !== null && key(option.name) !== optionKey ? []
    : option.values.filter((value) => key(value.name) === valueKey).map((value) => ({ optionId: option.id, valueId: value.id })));
}

/** Every way of giving each part its own option, as the picks of one combination each. */
function assignments(parts: readonly (readonly Pick[])[]): readonly (readonly Pick[])[] {
  const [first, ...rest] = parts;
  if (!first) return [[]];
  const tails = assignments(rest);
  return first.flatMap((pick) => tails.filter((tail) => tail.every((other) => other.optionId !== pick.optionId)).map((tail) => [pick, ...tail]));
}

const sameCombination = (variant: ProductVariant, picks: readonly Pick[]) => picks.every((pick) => variant.combination[pick.optionId] === pick.valueId);

/**
 * The variant a combination text names: values separated by «/», in any order, each one optionally written «Opción: valor».
 * A value that two options share needs its option unless the rest of the text settles it. `null` names the only variant of a product without options.
 */
export function matchVariantCombination(product: Product, text: string | null): Result<ProductVariant, VariantMatchError> {
  const notFound = err<VariantMatchError>({ code: "VARIANT_NOT_FOUND", message: "Variant does not exist" });
  const ambiguous = err<VariantMatchError>({ code: "VARIANT_AMBIGUOUS", message: "The value is in more than one option" });
  if (text === null) return product.options.length === 0 && product.variants.length === 1 ? ok(product.variants[0]) : notFound;
  const parts = text.split("/").map((part) => part.trim());
  if (product.options.length === 0 || parts.some((part) => part === "")) return notFound;
  const candidates = parts.map((part) => candidatesOf(product, part));
  if (candidates.some((found) => found.length === 0)) return notFound;
  if (parts.length !== product.options.length) return candidates.some((found) => new Set(found.map((pick) => pick.optionId)).size > 1) ? ambiguous : notFound;
  const matches = new Set(assignments(candidates).flatMap((picks) => product.variants.filter((variant) => sameCombination(variant, picks))));
  if (matches.size === 0) return notFound;
  return matches.size === 1 ? ok([...matches][0]!) : ambiguous;
}
