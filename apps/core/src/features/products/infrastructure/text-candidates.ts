import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isStatementTimeout } from "@core/src/shared/infrastructure/statement-timeout";
import type { ProductId } from "@core/src/features/products/domain/product";
import { productNameFolds } from "@core/src/features/products/domain/product-name-key";
import { allocateMentionWords, searchedWordCap, type TextMatchLimits } from "@core/src/features/products/domain/message-words";
import type { MessageCandidates } from "@core/src/features/products/application/find-message-candidates";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";
import type { CandidateReason, MentionCandidates, MentionMatches, MentionQuery } from "@core/src/features/products/application/find-mention-candidates";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

const unavailable = (cause: unknown) => {
  log.error({ event: "unable_to_find_message_candidates", companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_message_candidates");
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
};

const isPersistenceFailure = (cause: unknown) => cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError
  || cause instanceof Prisma.PrismaClientInitializationError;

const coverageRowSchema = z.object({
  mention: z.coerce.number().int().min(0), id: z.uuid(), sellable: z.boolean(), matches: z.coerce.number().int().min(0),
  /** Sellable products of the mention that entered only by its tags. */
  tagOnly: z.coerce.number().int().min(0).default(0),
  /** The summed word similarity; null when no word matched the name. */
  nameScore: z.number().nullable().default(null),
  tagIds: z.array(z.string()).default([]),
});
type CoverageRow = z.infer<typeof coverageRowSchema>;

const idsOf = (rows: readonly CoverageRow[], sellable: boolean) => rows.filter((row) => row.sellable === sellable).map(({ id }) => id as ProductId);
const reasonsOf = (rows: readonly CoverageRow[]): readonly CandidateReason[] =>
  rows.filter((row) => row.sellable).map((row) => ({ productId: row.id as ProductId, nameScore: row.nameScore, tagIds: row.tagIds as TaxonomyId[] }));

/**
 * Offered products (active, not hidden) ranked by coverage, the sum of `word_similarity` over the words their name matches:
 * the sellable ones (an active variant) and, apart, the ones with no active variant, which the reader gets as not sellable.
 * Scans the company's products as the app role under RLS, because the trigram index cannot serve these matches;
 * the cost is words × products, so the words are capped from the catalog size. A statement timeout is a result, not an error.
 */
export async function searchProductsByCoverage(words: readonly string[], limits: TextMatchLimits & Readonly<{ timeoutMs: number }>) {
  const companyId = getCompanyId();
  const started = performance.now();
  try {
    const found = await withinTransaction(async () => {
      await prisma.$queryRaw`SELECT set_config('jit', 'off', true)`;
      const [{ total }] = await prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
        SELECT count(*)::int AS total FROM "Product" WHERE "companyId" = ${companyId}::uuid AND status = 'active' AND NOT hidden`);
      const searched = words.slice(0, searchedWordCap(total, limits));
      const rows = await prisma.$queryRaw<unknown[]>(coverageQuery(companyId, searched, limits));
      return ok({ rows, wordsSearched: searched.length });
    }, { statementTimeoutMs: limits.timeoutMs });
    const parsed = z.array(coverageRowSchema).safeParse(found.data.rows);
    if (!parsed.success) {
      log.error({ event: "unable_to_find_message_candidates", companyId, errorCode: "PERSISTENCE_UNAVAILABLE" }, "unable_to_find_message_candidates");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read catalog" });
    }
    const candidates: MessageCandidates = { productIds: idsOf(parsed.data, true), unavailableProductIds: idsOf(parsed.data, false), matchCount: parsed.data[0]?.matches ?? 0,
      durationMs: Math.round(performance.now() - started), timedOut: false, wordsSearched: found.data.wordsSearched };
    log.info({ event: "message_candidates_found", companyId, wordCount: candidates.wordsSearched, matchCount: candidates.matchCount,
      candidateCount: candidates.productIds.length, unavailableCount: candidates.unavailableProductIds.length, durationMs: candidates.durationMs }, "message_candidates_found");
    return ok(candidates);
  } catch (cause) {
    if (isStatementTimeout(cause)) {
      const durationMs = Math.round(performance.now() - started);
      log.warn({ event: "message_candidates_timeout", companyId, wordCount: words.length, durationMs }, "message_candidates_timeout");
      return ok<MessageCandidates>({ productIds: [], unavailableProductIds: [], matchCount: 0, durationMs, timedOut: true, wordsSearched: 0 });
    }
    if (!isPersistenceFailure(cause)) throw cause;
    return unavailable(cause);
  }
}

/** The one ranking statement of a text; exported so the benchmark can explain exactly what runs. At most `candidates + unavailableCandidates` rows leave it. */
export function coverageQuery(companyId: string, words: readonly string[], limits: Pick<TextMatchLimits, "candidates" | "unavailableCandidates" | "minSimilarity">) {
  return mentionCoverageQuery(companyId, words.map(() => 0), words, { mentions: [], tags: [] }, { ...limits, tagWeight: 0 });
}

/** The tags of the mentions as parallel arrays: `tags[i]` is searched for `mentions[i]`. */
export type MentionTagPairs = Readonly<{ mentions: readonly number[]; tags: readonly string[] }>;
export type MentionQueryLimits = Pick<TextMatchLimits, "candidates" | "unavailableCandidates" | "minSimilarity"> & Readonly<{ tagWeight: number }>;

/**
 * The ranking of all the mentions of a message in one statement: `mentions[i]` is the mention that searches `words[i]`, and `tagPairs` lists the tags
 * each mention searches. A product qualifies by a name word (coverage, the sum of `word_similarity`) or, when it is sellable, by at least one tag
 * (`ProductTag`, served by its company and taxonomy index); the rank is `coverage + tagWeight × tag matches`. Per mention it keeps the top
 * `candidates` sellable rows and the top `unavailableCandidates` not-sellable rows (which only a name match brings). A not-sellable row is returned
 * only when the company has a product with an active variant, and never when a kept sellable product of the mention has the same name key
 * (lower case and the accent folds of `productNameFolds`). `matches` counts the mention's sellable name matches and `tagOnly` the sellable products
 * that entered by tags alone. Each row says why it came: its name score (null without a name match) and the mention tags it has.
 */
export function mentionCoverageQuery(companyId: string, mentions: readonly number[], words: readonly string[], tagPairs: MentionTagPairs, limits: MentionQueryLimits) {
  return Prisma.sql`
    WITH w AS (SELECT t.mention, t.word FROM unnest(${[...mentions]}::int[], ${[...words]}::text[]) AS t(mention, word)),
    wanted AS (SELECT t.mention, t.tag FROM unnest(${[...tagPairs.mentions]}::int[], ${[...tagPairs.tags]}::text[]) AS t(mention, tag)),
    matched AS (
      SELECT m.mention, p.id, p.name, sum(m.sim) AS coverage
      FROM "Product" p
      CROSS JOIN LATERAL (SELECT w.mention, word_similarity(w.word, p.name) AS sim FROM w) m
      WHERE p."companyId" = ${companyId}::uuid AND p.status = 'active' AND NOT p.hidden AND m.sim >= ${limits.minSimilarity}
      GROUP BY m.mention, p."companyId", p.id, p.name
    ),
    tagged AS (
      SELECT wanted.mention, p.id, p.name, count(*)::int AS "tagMatches", array_agg(pt."taxonomyId" ORDER BY pt."taxonomyId") AS "tagIds"
      FROM wanted
      JOIN "ProductTag" pt ON pt."companyId" = ${companyId}::uuid AND pt."taxonomyId" = wanted.tag
      JOIN "Product" p ON p."companyId" = pt."companyId" AND p.id = pt."productId" AND p.status = 'active' AND NOT p.hidden
      GROUP BY wanted.mention, p.id, p.name
    ),
    joined AS (
      SELECT coalesce(m.mention, g.mention) AS mention, coalesce(m.id, g.id) AS id, coalesce(m.name, g.name) AS name, m.coverage,
             coalesce(g."tagMatches", 0) AS "tagMatches", coalesce(g."tagIds", ARRAY[]::text[]) AS "tagIds"
      FROM matched m FULL OUTER JOIN tagged g ON g.mention = m.mention AND g.id = m.id
    ),
    sellability AS (
      SELECT j.*, EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = ${companyId}::uuid AND v."productId" = j.id AND v.status = 'active') AS sellable
      FROM joined j
    ),
    keyed AS (
      SELECT s.*, bool_or(s.sellable) OVER (PARTITION BY s.mention, translate(lower(s.name), ${productNameFolds.from}, ${productNameFolds.to})) AS "sellableTwin"
      FROM sellability s
      WHERE s.coverage IS NOT NULL OR s.sellable
    ),
    ranked AS (
      SELECT mention, id, sellable, coverage, "tagIds",
             row_number() OVER (PARTITION BY mention, sellable ORDER BY coalesce(coverage, 0) + ${limits.tagWeight}::float8 * "tagMatches" DESC, length(name), id) AS rank,
             (count(*) FILTER (WHERE sellable AND coverage IS NOT NULL) OVER (PARTITION BY mention))::int AS matches,
             (count(*) FILTER (WHERE sellable AND coverage IS NULL) OVER (PARTITION BY mention))::int AS "tagOnly"
      FROM keyed
      WHERE sellable OR (NOT "sellableTwin"
        AND EXISTS (SELECT 1 FROM "Product" a WHERE a."companyId" = ${companyId}::uuid
          AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = a."companyId" AND v."productId" = a.id AND v.status = 'active')))
    )
    SELECT mention, id, sellable, matches, "tagOnly", coverage::float8 AS "nameScore", "tagIds" FROM ranked
    WHERE (sellable AND rank <= ${limits.candidates}) OR (NOT sellable AND rank <= ${limits.unavailableCandidates})
    ORDER BY mention, sellable DESC, rank`;
}

/** Limits of a message's mention search; `pairBudget` is shared by all its mentions, never per mention. */
export type MentionSearchLimits = TextMatchLimits & Readonly<{ timeoutMs: number; tagWeight: number }>;

const timedOutResult = (mentions: number, started: number): MentionCandidates =>
  ({ mentions: Array.from({ length: mentions }, () => ({ productIds: [], unavailableProductIds: [], matchCount: 0, tagMatchCount: 0, reasons: [], wordsSearched: 0 })), durationMs: Math.round(performance.now() - started), timedOut: true });

/** A statement always gets at least this long, however much of the budget the wait for a connection used (design §5.1 step 6). */
export const MIN_STATEMENT_MS = 200;

/** Waiting for a connection past `maxWait` is Prisma's P2028; like a statement timeout, it is a result, not an error. */
export const isTransactionStartTimeout = (cause: unknown) => cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2028" && /start a transaction/i.test(cause.message);

/**
 * Every mention of a message in one transaction, one connection and one ranking statement (design §5.1 step 6). The words come from
 * `allocateMentionWords`, so words × active products stays within the pair budget except at the floor. The whole call, the wait for a
 * connection included, has `limits.timeoutMs`: the transaction waits at most that long for a connection and each statement gets what is left,
 * never less than 200 ms. Call it outside any transaction: inside one, `maxWait` is ignored and the outer transaction keeps this statement timeout.
 */
export async function searchMentionsByCoverage(mentions: readonly MentionQuery[], limits: MentionSearchLimits): Promise<Result<MentionCandidates, PersistenceError>> {
  const companyId = getCompanyId();
  const started = performance.now();
  const remainingMs = () => Math.floor(limits.timeoutMs - (performance.now() - started));
  try {
    const found = await withinTransaction(async () => {
      const limitStatement = () => prisma.$queryRaw`SELECT set_config('statement_timeout', ${`${Math.max(remainingMs(), MIN_STATEMENT_MS)}ms`}, true), set_config('jit', 'off', true)`;
      await limitStatement();
      const [{ total }] = await prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
        SELECT count(*)::int AS total FROM "Product" WHERE "companyId" = ${companyId}::uuid AND status = 'active' AND NOT hidden`);
      const searched = allocateMentionWords(mentions.map(({ words }) => words), total, limits);
      const pairs = searched.flatMap((words, mention) => words.map((word) => ({ mention, word })));
      // Tags are searched even when a mention has no word left: the screenshot path sends tags alone.
      const tagPairs = mentions.flatMap(({ tagIds }, mention) => [...new Set(tagIds)].map((tag) => ({ mention, tag })));
      if (!pairs.length && !tagPairs.length) return ok({ kind: "searched" as const, searched, rows: [] as unknown[] });
      await limitStatement();
      const rows = await prisma.$queryRaw<unknown[]>(mentionCoverageQuery(companyId, pairs.map(({ mention }) => mention), pairs.map(({ word }) => word),
        { mentions: tagPairs.map(({ mention }) => mention), tags: tagPairs.map(({ tag }) => tag) }, limits));
      return ok({ kind: "searched" as const, searched, rows });
    }, { maxWait: limits.timeoutMs });
    const parsed = z.array(coverageRowSchema).safeParse(found.data.rows);
    if (!parsed.success) return unavailable(parsed.error);
    const result: MentionCandidates = { mentions: found.data.searched.map((words, mention): MentionMatches => {
      const rows = parsed.data.filter((row) => row.mention === mention);
      return { productIds: idsOf(rows, true), unavailableProductIds: idsOf(rows, false), matchCount: rows[0]?.matches ?? 0, tagMatchCount: rows[0]?.tagOnly ?? 0,
        reasons: reasonsOf(rows), wordsSearched: words.length };
    }), durationMs: Math.round(performance.now() - started), timedOut: false };
    log.info({ event: "mention_candidates_found", companyId, mentionCount: mentions.length, wordCount: found.data.searched.reduce((sum, words) => sum + words.length, 0),
      candidateCount: result.mentions.reduce((sum, { productIds }) => sum + productIds.length, 0),
      tagMatchCount: result.mentions.reduce((sum, { tagMatchCount }) => sum + tagMatchCount, 0), mentionsWithTags: mentions.filter(({ tagIds }) => tagIds.length > 0).length, unavailableCount: result.mentions.reduce((sum, { unavailableProductIds }) => sum + unavailableProductIds.length, 0),
      durationMs: result.durationMs }, "mention_candidates_found");
    return ok(result);
  } catch (cause) {
    if (isStatementTimeout(cause) || isTransactionStartTimeout(cause)) {
      log.warn({ event: "mention_candidates_timeout", companyId, mentionCount: mentions.length, durationMs: Math.round(performance.now() - started) }, "mention_candidates_timeout");
      return ok(timedOutResult(mentions.length, started));
    }
    if (!isPersistenceFailure(cause)) throw cause;
    return unavailable(cause);
  }
}
