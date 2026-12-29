import type { ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import type { TagVocabularyEntry } from "@core/src/features/products/domain/product-tags";

/** Enough for an idea of the shop: the most common kinds come first, so the cut leaves the rarest out. */
const maxShopKinds = 12;

const isAncestor = (id: string, other: string) => other.startsWith(`${id}-`);

/** The kinds of product the shop sells, most common first: the categories of its tag vocabulary, without those a listed one already names in its path. Empty when the shop has no tags. */
export function shopKinds({ tagVocabulary = [] }: Pick<ReadingInput, "tagVocabulary">): readonly string[] {
  const categories = tagVocabulary.filter((entry: TagVocabularyEntry) => entry.kind === "category");
  return categories.filter(({ id }) => !categories.some((other) => isAncestor(id, other.id))).slice(0, maxShopKinds).map(({ label }) => label);
}
