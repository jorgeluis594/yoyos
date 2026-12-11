import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { matchKeyOf } from "@core/src/features/products/domain/product-search";
import type { OptionId, OptionValueId, Product, ProductVariant } from "@core/src/features/products/domain/product";

export type VariantMatchError = Readonly<{ code: "VARIANT_NOT_FOUND" | "VARIANT_AMBIGUOUS"; message: string }>;

type Pick = Readonly<{ optionId: OptionId; valueId: OptionValueId }>;

/** Case, accents, repeated spaces and spaces around a «/» inside a value do not tell two spellings apart. */
const key = (text: string) => matchKeyOf(text).replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");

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

/** Every way of joining neighbouring pieces back with «/», each result being the parts of one reading of the text. */
function groupings(pieces: readonly string[]): readonly (readonly string[])[] {
  if (pieces.length === 0) return [[]];
  const results: (readonly string[])[] = [];
  for (let size = 1; size <= pieces.length; size += 1) {
    const head = pieces.slice(0, size).join("/");
    for (const tail of groupings(pieces.slice(size))) results.push([head, ...tail]);
  }
  return results;
}

const maxPieces = 12;

/**
 * The variant a combination text names: values separated by «/», in any order, each one optionally written «Opción: valor».
 * A value may itself contain «/» («10/12»): every «/» is tried as a separator and as part of a value, and the readings that name a variant are merged.
 * A value that two options share needs its option unless the rest of the text settles it. `null` names the only variant of a product without options.
 */
export function matchVariantCombination(product: Product, text: string | null): Result<ProductVariant, VariantMatchError> {
  const notFound = err<VariantMatchError>({ code: "VARIANT_NOT_FOUND", message: "Variant does not exist" });
  const ambiguous = err<VariantMatchError>({ code: "VARIANT_AMBIGUOUS", message: "The value is in more than one option" });
  if (text === null) return product.options.length === 0 && product.variants.length === 1 ? ok(product.variants[0]) : notFound;
  const pieces = text.split("/").map((piece) => piece.trim());
  if (product.options.length === 0 || pieces.length > maxPieces || pieces.some((piece) => piece === "")) return notFound;
  const matches = new Set<ProductVariant>();
  let spansOptions = false;
  for (const parts of groupings(pieces)) {
    const candidates = parts.map((part) => candidatesOf(product, part));
    if (candidates.some((found) => found.length === 0)) continue;
    if (parts.length !== product.options.length) { spansOptions ||= candidates.some((found) => new Set(found.map((pick) => pick.optionId)).size > 1); continue; }
    for (const picks of assignments(candidates)) for (const variant of product.variants) if (sameCombination(variant, picks)) matches.add(variant);
  }
  if (matches.size === 1) return ok([...matches][0]!);
  return matches.size > 1 || spansOptions ? ambiguous : notFound;
}
