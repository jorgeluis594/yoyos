import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** One mention of a message: its words and the tags of the store's vocabulary the extraction gave it (none until the reader maps buyer words to tags). */
export type MentionQuery = Readonly<{ words: string; tagIds: readonly TaxonomyId[] }>;

/** Why a candidate came: its summed name score (null when no word matched its name: it entered by tags alone) and the mention tags it has. */
export type CandidateReason = Readonly<{ productId: ProductId; nameScore: number | null; tagIds: readonly TaxonomyId[] }>;

/** What one mention found; a mention with no `wordsSearched` was not searched (the pair budget gave it no word). */
export type MentionMatches = Readonly<{
  /** Sellable products (an active variant), best coverage first. */
  productIds: readonly ProductId[];
  /** Products with no active variant, apart from the sellable ones. */
  unavailableProductIds: readonly ProductId[];
  /** Sellable products that matched at least one word, before the cut. */
  matchCount: number;
  /** Sellable products that entered only by the mention's tags. */
  tagMatchCount: number;
  /** One per product in `productIds`, in the same order. */
  reasons: readonly CandidateReason[];
  wordsSearched: number;
}>;

export type MentionCandidates = Readonly<{
  /** One entry per mention, in the order given. */
  mentions: readonly MentionMatches[];
  durationMs: number;
  /** Running out of the budget (waiting for a connection or the statement) is a result, not an error: every mention is then empty. */
  timedOut: boolean;
}>;

export type FindMentionCandidatesDependencies = Readonly<{
  /** One transaction and one ranking statement for all the mentions; allocates the words from the catalog size itself. */
  searchMentions: (mentions: readonly MentionQuery[]) => Promise<Result<MentionCandidates, PersistenceError>>;
}>;

export const noMentionMatches: MentionMatches = { productIds: [], unavailableProductIds: [], matchCount: 0, tagMatchCount: 0, reasons: [], wordsSearched: 0 };

/** The candidates of every mention of a message, searched together with no model call. No mentions means no query. */
export async function findMentionCandidates(mentions: readonly MentionQuery[], deps: FindMentionCandidatesDependencies): Promise<Result<MentionCandidates, PersistenceError>> {
  if (!mentions.length) return ok({ mentions: [], durationMs: 0, timedOut: false });
  return deps.searchMentions(mentions);
}
