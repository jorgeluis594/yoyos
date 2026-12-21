import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { categoryPathLabel, emptyTagVocabulary, tagKindOf, type TagVocabulary, type TagVocabularyEntry, type Taxonomy, type TaxonomyId } from "@core/src/features/products/domain/product-tags";

/** The vocabulary types live in the products domain, where orders' domain may read them. */
export { emptyTagVocabulary, type TagVocabulary, type TagVocabularyEntry };

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type TagCountRows = Readonly<{ rows: readonly Readonly<{ id: string; products: number }>[]; timedOut: boolean }>;

export type FindTagVocabularyDependencies = Readonly<{
  taxonomy: Taxonomy;
  /** The tags of the company's offered products with their product counts, most products first, at most `limit`. */
  readOfferedTagCounts: (limit: number) => Promise<Result<TagCountRows, PersistenceError>>;
  limit: number;
}>;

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
  const fields = { event: "product_tag_vocabulary_read", companyId: access.companyId, entries: entries.length, timedOut: read.data.timedOut, durationMs: Math.round(performance.now() - started) };
  // A timed-out read leaves the locator and the extraction without tags, so it is visible at warn.
  if (read.data.timedOut) log.warn(fields, "product_tag_vocabulary_read");
  else log.debug(fields, "product_tag_vocabulary_read");
  return ok({ entries, timedOut: read.data.timedOut });
}
