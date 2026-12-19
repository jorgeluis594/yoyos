import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { categoryPathLabel, tagKindOf, type Taxonomy, type TaxonomyId } from "@core/src/features/products/domain/product-tags";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** One tag the store has: a category with its path as label, or a value with the attribute it belongs to. */
export type TagVocabularyEntry = Readonly<{ id: TaxonomyId; kind: "category" | "value"; label: string; attribute: string | null }>;

/** `timedOut` means the read ran out of its budget: the vocabulary is then empty and the message is searched by name. */
export type TagVocabulary = Readonly<{ entries: readonly TagVocabularyEntry[]; timedOut: boolean }>;

export type TagCountRows = Readonly<{ rows: readonly Readonly<{ id: string; products: number }>[]; timedOut: boolean }>;

export type FindTagVocabularyDependencies = Readonly<{
  taxonomy: Taxonomy;
  /** The tags of the company's offered products with their product counts, most products first, at most `limit`. */
  readOfferedTagCounts: (limit: number) => Promise<Result<TagCountRows, PersistenceError>>;
  limit: number;
}>;

export const emptyTagVocabulary: TagVocabulary = { entries: [], timedOut: false };

function entryOf(taxonomy: Taxonomy, id: TaxonomyId): TagVocabularyEntry | null {
  const kind = tagKindOf(taxonomy, id);
  if (kind === "category") return { id, kind, label: categoryPathLabel(taxonomy, id)!, attribute: null };
  if (kind !== "value") return null;
  const attribute = taxonomy.attributes.get(taxonomy.valueAttribute.get(id)!);
  const value = attribute?.values.find((option) => option.id === id);
  return attribute && value ? { id, kind, label: value.label, attribute: attribute.label } : null;
}

/** The category and value tags that at least one offered product of the company has, most common first. Ids the loaded taxonomy does not know are dropped and counted once. */
export async function findTagVocabulary(access: Readonly<{ companyId: CompanyId }>, deps: FindTagVocabularyDependencies): Promise<Result<TagVocabulary, PersistenceError>> {
  const started = performance.now();
  const read = await deps.readOfferedTagCounts(deps.limit);
  if (!read.success) return read;
  const entries = read.data.rows.flatMap(({ id }) => {
    const entry = entryOf(deps.taxonomy, id as TaxonomyId);
    return entry ? [entry] : [];
  });
  const unknown = read.data.rows.length - entries.length;
  if (unknown > 0) log.warn({ event: "product_tag_vocabulary_unknown_ids", companyId: access.companyId, count: unknown, taxonomyVersion: deps.taxonomy.version }, "product_tag_vocabulary_unknown_ids");
  log.debug({ event: "product_tag_vocabulary_read", companyId: access.companyId, entries: entries.length, timedOut: read.data.timedOut, durationMs: Math.round(performance.now() - started) }, "product_tag_vocabulary_read");
  return ok({ entries, timedOut: read.data.timedOut });
}
