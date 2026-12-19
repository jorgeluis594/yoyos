import { createHash } from "node:crypto";
import type { ProductTagging, Taxonomy, TaxonomyAttribute, TaxonomyId, TaxonomyOption } from "@core/src/features/products/domain/product-tags";
import { categoryPathLabel } from "@core/src/features/products/domain/product-tags";
import type { ImageId } from "@core/src/features/products/domain/product";

export const OTHER = "other";
export type NodeChoice = TaxonomyId | typeof OTHER;
export type TaggedValues = readonly Readonly<{ attributeId: TaxonomyId; valueIds: readonly TaxonomyId[] }>[];

/** What a level offers: the options and whether they already are every descendant of the node (the last level, whatever the depth). */
export type LevelOptions = Readonly<{ options: readonly TaxonomyOption[]; flattened: boolean }>;

function descendants(taxonomy: Taxonomy, node: TaxonomyId, limit: number): TaxonomyId[] | null {
  const found: TaxonomyId[] = [];
  const pending = [...taxonomy.nodes.get(node)?.children ?? []];
  while (pending.length) {
    const id = pending.shift()!;
    found.push(id);
    if (found.length > limit) return null;
    pending.push(...taxonomy.nodes.get(id)?.children ?? []);
  }
  return found;
}

const labelled = (taxonomy: Taxonomy, ids: readonly TaxonomyId[]): TaxonomyOption[] =>
  ids.map((id) => ({ id, label: categoryPathLabel(taxonomy, id) ?? id }));

/**
 * The options of one level: every descendant of the node flattened when they fit in `maxOptions`, otherwise its children. `null` is the root, whose
 * children are the verticals. Below the root the node itself comes first: a dress that is no kind of dress in particular is a «Vestidos», not an «other».
 */
export function optionsAt(taxonomy: Taxonomy, node: TaxonomyId | null, maxOptions: number): LevelOptions {
  if (node === null) {
    const verticals = [...taxonomy.nodes.values()].filter(({ parent }) => parent === null).map(({ id }) => id);
    return { options: labelled(taxonomy, verticals), flattened: false };
  }
  const all = descendants(taxonomy, node, maxOptions);
  return all ? { options: labelled(taxonomy, [node, ...all]), flattened: true }
    : { options: labelled(taxonomy, [node, ...taxonomy.nodes.get(node)?.children ?? []]), flattened: false };
}

/** The model's pick, only when it is one of the offered options or `other`. */
export function parseNodeChoice(options: readonly TaxonomyOption[], raw: string): NodeChoice | null {
  if (raw === OTHER) return OTHER;
  return options.find(({ id }) => id === raw)?.id ?? null;
}

/** The attributes of a category the tagger can be asked about: those with at most `maxValues` values, so one question never exceeds the provider's choice limit. Longer lists are never asked. */
export function attributesToAsk(taxonomy: Taxonomy, category: TaxonomyId, maxValues: number): readonly TaxonomyAttribute[] {
  return (taxonomy.nodes.get(category)?.attributes ?? []).flatMap((id) => taxonomy.attributes.get(id) ?? []).filter(({ values }) => values.length <= maxValues);
}

/** Keeps the values the category's attributes offer and drops every unknown attribute, unknown value and empty attribute. */
export function parseAttributeChoice(taxonomy: Taxonomy, category: TaxonomyId, raw: readonly Readonly<{ attributeId: string; valueIds: readonly string[] }>[]): TaggedValues {
  const allowed = new Set(taxonomy.nodes.get(category)?.attributes ?? []);
  const kept = new Map<TaxonomyId, Set<TaxonomyId>>();
  for (const { attributeId, valueIds } of raw) {
    const attribute = taxonomy.attributes.get(attributeId as TaxonomyId);
    if (!attribute || !allowed.has(attribute.id)) continue;
    const offered = new Set(attribute.values.map(({ id }) => id));
    for (const valueId of valueIds) if (offered.has(valueId as TaxonomyId)) kept.set(attribute.id, (kept.get(attribute.id) ?? new Set()).add(valueId as TaxonomyId));
  }
  return [...kept].map(([attributeId, valueIds]) => ({ attributeId, valueIds: [...valueIds] }));
}

type Source = Readonly<{ sourceHash: string; taxonomyVersion: string }>;

/** `other` stores no category and no values; a category stores its path below the vertical (itself included). */
export function buildProductTagging(taxonomy: Taxonomy, choice: NodeChoice, values: TaggedValues, source: Source): ProductTagging {
  if (choice === OTHER) return { kind: "other", ...source };
  const path = taxonomy.nodes.get(choice)?.path ?? [choice];
  return { kind: "tagged", categoryId: choice, path: path.length > 1 ? path.slice(1) : path, values, ...source };
}

/** The tag rows of a tagging: the categories of its path and every value. */
export function taggingTagIds(tagging: ProductTagging): readonly Readonly<{ taxonomyId: TaxonomyId; kind: "category" | "value" }>[] {
  if (tagging.kind === "other") return [];
  return [
    ...tagging.path.map((taxonomyId) => ({ taxonomyId, kind: "category" as const })),
    ...tagging.values.flatMap(({ valueIds }) => valueIds.map((taxonomyId) => ({ taxonomyId, kind: "value" as const }))),
  ];
}

/** The name and the ordered photos are everything tagging reads, so a change in either (and only those) makes a stored tagging stale. */
export function tagSourceHash(name: string, photoIds: readonly ImageId[]): string {
  return createHash("sha256").update(`${name}\n${photoIds.join(",")}`).digest("hex");
}
