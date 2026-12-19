import type { ProductId } from "@core/src/features/products/domain/product";

/** A category id (`aa-1-2`), an attribute id (`a5`) or an attribute value id (`v14`) of the loaded taxonomy; labels are never stored. */
export type TaxonomyId = string & { readonly __brand: "TaxonomyId" };

export type TaxonomyOption = Readonly<{ id: TaxonomyId; label: string }>;
export type TaxonomyAttribute = Readonly<{ id: TaxonomyId; label: string; values: readonly TaxonomyOption[] }>;

export type TaxonomyNode = Readonly<{
  id: TaxonomyId;
  /** Its own name in Spanish; the full path is `categoryPathLabel`. */
  label: string;
  /** The ids from its vertical down to this node. */
  path: readonly TaxonomyId[];
  parent: TaxonomyId | null;
  children: readonly TaxonomyId[];
  /** Ids of the attributes a product of this category can have. */
  attributes: readonly TaxonomyId[];
}>;

export type Taxonomy = Readonly<{
  version: string;
  nodes: ReadonlyMap<TaxonomyId, TaxonomyNode>;
  attributes: ReadonlyMap<TaxonomyId, TaxonomyAttribute>;
  /** The attribute a value belongs to. */
  valueAttribute: ReadonlyMap<TaxonomyId, TaxonomyId>;
}>;

export type ProductTagKind = "category" | "value";

/** A raw id, only if the loaded taxonomy has it as a category, an attribute or a value; model output and stored rows go through here. */
export function parseTaxonomyId(taxonomy: Taxonomy, raw: string): TaxonomyId | null {
  const id = raw as TaxonomyId;
  return taxonomy.nodes.has(id) || taxonomy.attributes.has(id) || taxonomy.valueAttribute.has(id) ? id : null;
}

/** The kind of a tag id, or null when it is not a category or a value of this taxonomy (an attribute is not a tag). */
export function tagKindOf(taxonomy: Taxonomy, id: TaxonomyId): ProductTagKind | null {
  if (taxonomy.nodes.has(id)) return "category";
  return taxonomy.valueAttribute.has(id) ? "value" : null;
}

const pathSeparator = " › ";

/** The names from below the vertical down to the category (`Prendas de vestir › Vestidos`); a vertical alone gives its own name. */
export function categoryPathLabel(taxonomy: Taxonomy, id: TaxonomyId): string | null {
  const node = taxonomy.nodes.get(id);
  if (!node) return null;
  const names = node.path.slice(node.path.length > 1 ? 1 : 0).map((step) => taxonomy.nodes.get(step)?.label ?? "");
  return names.join(pathSeparator);
}

/** `Color: Rojo` for a value, the path for a category; null for an id that is not a tag of this taxonomy. */
export function tagLabel(taxonomy: Taxonomy, id: TaxonomyId): string | null {
  const kind = tagKindOf(taxonomy, id);
  if (kind === "category") return categoryPathLabel(taxonomy, id);
  if (kind !== "value") return null;
  const attribute = taxonomy.attributes.get(taxonomy.valueAttribute.get(id)!);
  const value = attribute?.values.find((option) => option.id === id);
  return attribute && value ? `${attribute.label}: ${value.label}` : null;
}

/** What tagging decided for a product; `other` means no category of the taxonomy fits and stores no tags. */
export type ProductTagging =
  | Readonly<{ kind: "tagged"; categoryId: TaxonomyId; path: readonly TaxonomyId[]; values: readonly Readonly<{ attributeId: TaxonomyId; valueIds: readonly TaxonomyId[] }>[]; sourceHash: string; taxonomyVersion: string }>
  | Readonly<{ kind: "other"; sourceHash: string; taxonomyVersion: string }>;

export type ProductTagRow = Readonly<{ productId: ProductId; taxonomyId: TaxonomyId; kind: ProductTagKind }>;

/** One tag the store has: a category with its path as label, or a value with the attribute it belongs to. */
export type TagVocabularyEntry = Readonly<{ id: TaxonomyId; kind: ProductTagKind; label: string; attribute: string | null }>;

/** `timedOut` means the read ran out of its budget: the vocabulary is then empty and the message is searched by name. */
export type TagVocabulary = Readonly<{ entries: readonly TagVocabularyEntry[]; timedOut: boolean }>;

export const emptyTagVocabulary: TagVocabulary = { entries: [], timedOut: false };
