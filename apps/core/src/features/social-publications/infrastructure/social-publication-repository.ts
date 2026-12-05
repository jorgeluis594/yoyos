import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { socialPublicationNotFound, type KeyViolation, type NotFound, type PersistenceError, type ProductNotFound, type StoredDataError } from "@core/src/features/social-publications/application/errors";
import type { SocialPublicationPosition } from "@core/src/features/social-publications/application/find-social-publication-page";
import type { SocialPublication, SocialPublicationChange, SocialPublicationDetail, SocialPublicationId, SocialPublicationSummary } from "@core/src/features/social-publications/domain/social-publication";
import type { ProductId } from "@core/src/features/products/domain/product";
import { parseStoredPublication, type PublicationRow } from "@core/src/features/social-publications/infrastructure/social-publication-rows";
import type { PublicationFact } from "@core/src/features/social-publications/domain/publication-weeks";

/** A database failure becomes an answer with the stage that failed; anything else is a bug and is rethrown. */
function persistenceFailure(stage: string, cause: unknown): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The publications could not be reached.", stage, cause });
}

const isKnownError = (cause: unknown, code: string) => cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === code;

/** The stored columns of a format and its metrics. A photo or a story has no duration. */
function columns(publication: Pick<SocialPublicationChange, "format" | "startedAt" | "metrics">) {
  const { format, startedAt, metrics } = publication;
  return {
    channel: format.channel,
    contentType: format.contentType,
    startedAt,
    durationSeconds: format.contentType === "live" || format.contentType === "video" ? format.durationSeconds : null,
    viewCount: metrics.viewCount,
    saveCount: metrics.saveCount,
    shareCount: metrics.shareCount,
  };
}

export async function publicationExists(id: SocialPublicationId): Promise<Result<boolean, PersistenceError>> {
  try {
    const row = await prisma.socialPublication.findFirst({ where: { companyId: getCompanyId(), id }, select: { id: true } });
    return ok(row !== null);
  } catch (cause) { return persistenceFailure("exists", cause); }
}

/** Both a primary-key and a product-key violation return without another statement: PostgreSQL has aborted the transaction. */
export async function insertPublication(publication: SocialPublication): Promise<Result<null, PersistenceError | KeyViolation>> {
  const { companyId, id, productIds, externalId } = publication;
  try {
    await prisma.socialPublication.create({ data: {
      id, companyId, externalId, ...columns(publication),
      products: { createMany: { data: productIds.map((productId) => ({ productId })) } },
    } });
    return ok(null);
  } catch (cause) {
    if (isKnownError(cause, "P2002")) return err({ code: "ID_CONFLICT", message: "The publication id is already in use." });
    if (isKnownError(cause, "P2003")) return err({ code: "PRODUCT_NOT_FOUND", message: "A product does not exist." });
    return persistenceFailure("insert_publication", cause);
  }
}

/** The row update takes the row lock, which serializes concurrent edits and deletes of the same publication. */
export async function replacePublication(change: SocialPublicationChange): Promise<Result<null, NotFound | PersistenceError | ProductNotFound>> {
  const companyId = getCompanyId();
  let stage = "update_publication";
  try {
    const updated = await prisma.socialPublication.updateMany({ where: { companyId, id: change.id }, data: columns(change) });
    if (updated.count === 0) return err(socialPublicationNotFound);
    stage = "replace_products";
    await prisma.socialPublicationProduct.deleteMany({ where: { companyId, publicationId: change.id, productId: { notIn: [...change.productIds] } } });
    await prisma.socialPublicationProduct.createMany({ data: change.productIds.map((productId) => ({ companyId, publicationId: change.id, productId })), skipDuplicates: true });
    return ok(null);
  } catch (cause) {
    if (stage === "replace_products" && isKnownError(cause, "P2003")) return err({ code: "PRODUCT_NOT_FOUND", message: "A product does not exist." });
    return persistenceFailure(stage, cause);
  }
}

export async function deletePublication(id: SocialPublicationId): Promise<Result<"deleted" | "missing", PersistenceError>> {
  try {
    const deleted = await prisma.socialPublication.deleteMany({ where: { companyId: getCompanyId(), id } });
    return ok(deleted.count === 0 ? "missing" : "deleted");
  } catch (cause) { return persistenceFailure("delete_publication", cause); }
}

type ShownProductsRow = Readonly<{ id: string; count: bigint | number; firstNames: string[] | null }>;

/** One read snapshot: the rows, the total and the shown products agree. An empty page skips the products query. */
export async function readPage(criteria: Readonly<{ offset: number; limit: number }>): Promise<Result<Readonly<{ items: readonly SocialPublicationSummary[]; total: number }>, PersistenceError | StoredDataError>> {
  const companyId = getCompanyId();
  try {
    const { rows, total, shown } = await withinReadSnapshot(async () => {
      const [rows, total] = [
        await prisma.socialPublication.findMany({ where: { companyId }, orderBy: [{ startedAt: "desc" }, { id: "asc" }], skip: criteria.offset, take: criteria.limit }),
        await prisma.socialPublication.count({ where: { companyId } }),
      ];
      const ids = rows.map((row) => row.id);
      const shown = ids.length === 0 ? [] : await prisma.$queryRaw<ShownProductsRow[]>(shownProductsQuery(companyId, ids));
      return { rows, total, shown };
    });
    const byId = new Map(shown.map((row) => [row.id, { count: Number(row.count), firstNames: row.firstNames ?? [] }]));
    const items: SocialPublicationSummary[] = [];
    for (const row of rows) {
      const stored = parseStoredPublication(row, companyId);
      if (!stored.success) return stored;
      items.push({ ...stored.data, shownProducts: byId.get(row.id) ?? { count: 0, firstNames: [] } });
    }
    return ok({ items, total });
  } catch (cause) { return persistenceFailure("read_page", cause); }
}

function shownProductsQuery(companyId: string, pageIds: readonly string[]) {
  return Prisma.sql`
    SELECT sp.id,
           (SELECT count(*) FROM "SocialPublicationProduct" spp WHERE spp."companyId" = sp."companyId" AND spp."publicationId" = sp.id) AS "count",
           names."firstNames"
    FROM "SocialPublication" sp
    CROSS JOIN LATERAL (
      SELECT array_agg(p.name ORDER BY p.name, p.id) AS "firstNames"
      FROM (SELECT p.name, p.id
            FROM "SocialPublicationProduct" spp
            JOIN "Product" p ON p."companyId" = spp."companyId" AND p.id = spp."productId"
            WHERE spp."companyId" = sp."companyId" AND spp."publicationId" = sp.id
            ORDER BY p.name, p.id LIMIT 2) p
    ) names
    WHERE sp."companyId" = ${companyId}::uuid AND sp.id = ANY(${[...pageIds]}::uuid[])`;
}

/** The row with all its products, current names, ordered by name then id. `null` when the company has no such publication. */
export async function readPublication(id: SocialPublicationId): Promise<Result<SocialPublicationDetail | null, PersistenceError | StoredDataError>> {
  const companyId = getCompanyId();
  try {
    // One read snapshot: a concurrent edit cannot show old fields with the new product set.
    const row = await withinReadSnapshot(() => prisma.socialPublication.findFirst({
      where: { companyId, id },
      include: { products: { orderBy: [{ product: { name: "asc" } }, { productId: "asc" }], include: { product: { select: { name: true } } } } },
    }));
    if (row === null) return ok(null);
    const stored = parseStoredPublication(row, companyId);
    if (!stored.success) return stored;
    return ok({ ...stored.data, products: row.products.map((link) => ({ id: link.productId as ProductId, name: link.product.name })), createdAt: row.createdAt, updatedAt: row.updatedAt });
  } catch (cause) { return persistenceFailure("read_publication", cause); }
}

/** How many rows come before the position in the list order, `startedAt DESC, id ASC`. */
export async function countBefore(position: SocialPublicationPosition): Promise<Result<number, PersistenceError>> {
  try {
    const [row] = await prisma.$queryRaw<{ count: bigint }[]>(Prisma.sql`
      SELECT count(*) AS "count" FROM "SocialPublication"
      WHERE "companyId" = ${getCompanyId()}::uuid AND "startedAt" >= ${position.startedAt}::timestamptz
        AND ("startedAt" > ${position.startedAt}::timestamptz OR id < ${position.id}::uuid)`);
    return ok(Number(row.count));
  } catch (cause) { return persistenceFailure("count_before", cause); }
}


/** The company's earliest publication start, or `null` without publications. Top-1 on `(companyId, startedAt DESC, id)`. */
export async function firstPublicationStart(): Promise<Result<Date | null, PersistenceError>> {
  try {
    const [row] = await prisma.$queryRaw<{ first: Date | null }[]>(Prisma.sql`SELECT MIN("startedAt") AS "first" FROM "SocialPublication" WHERE "companyId" = ${getCompanyId()}::uuid`);
    return ok(row?.first ?? null);
  } catch (cause) { return persistenceFailure("first_publication", cause); }
}

/**
 * The publications that started in `[from, before)`, with their own columns only: no product subqueries. The bounds are untyped parameters,
 * never `::timestamptz`, so the forced RLS policy keeps the index. An invalid stored row fails the whole read with its id.
 */
export async function publicationsStartedBetween(from: Date, before: Date): Promise<Result<readonly PublicationFact[], PersistenceError | StoredDataError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<PublicationRow[]>(Prisma.sql`
      SELECT "id", "channel", "contentType", "startedAt", "durationSeconds", "viewCount", "saveCount", "shareCount", "externalId"
      FROM "SocialPublication"
      WHERE "companyId" = ${companyId}::uuid AND "startedAt" >= ${from} AND "startedAt" < ${before}`);
    const facts: PublicationFact[] = [];
    for (const row of rows) {
      const stored = parseStoredPublication(row, companyId);
      if (!stored.success) return stored;
      facts.push({ startedAt: stored.data.startedAt, format: stored.data.format, viewCount: stored.data.metrics.viewCount });
    }
    return ok(facts);
  } catch (cause) { return persistenceFailure("publications_between", cause); }
}
