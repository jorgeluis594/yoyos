import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import type { ProductTagging } from "@core/src/features/products/domain/product-tags";
import { tagSourceHash, taggingTagIds } from "@core/src/features/products/domain/tagging-levels";
import type { TaggingSource } from "@core/src/features/products/application/tag-product";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type SaveOutcome = "saved" | "superseded" | "product_gone";

const unavailable: PersistenceError = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access product tags" };
const invalidStored: InvalidStoredData = { code: "INVALID_STORED_DATA", message: "Stored product data is invalid" };

const sourceRowSchema = z.object({
  id: z.uuid(), name: z.string(), photoIds: z.array(z.uuid()),
  sourceHash: z.string().nullable(), taxonomyVersion: z.string().nullable(),
});

const toSource = (row: z.infer<typeof sourceRowSchema>): TaggingSource => ({
  name: row.name, photoIds: row.photoIds as ImageId[],
  stored: row.sourceHash !== null && row.taxonomyVersion !== null ? { sourceHash: row.sourceHash, taxonomyVersion: row.taxonomyVersion } : null,
});

/** Name, photos in position order and stored tagging of the products selected by `where`, in one statement with no read per product. */
function sourcesQuery(where: Prisma.Sql) {
  return Prisma.sql`
    SELECT p.id, p.name, t."sourceHash", t."taxonomyVersion",
      COALESCE((SELECT array_agg(pp."imageId" ORDER BY pp.position) FROM "ProductPhoto" pp WHERE pp."companyId" = p."companyId" AND pp."productId" = p.id), '{}') AS "photoIds"
    FROM "Product" p
    LEFT JOIN "ProductTagging" t ON t."companyId" = p."companyId" AND t."productId" = p.id
    ${where}`;
}

async function readSources(where: Prisma.Sql): Promise<Result<z.infer<typeof sourceRowSchema>[], PersistenceError | InvalidStoredData>> {
  let rows: unknown[];
  try { rows = await prisma.$queryRaw<unknown[]>(sourcesQuery(where)); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_read_tagging_source", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_tagging_source");
    return err(unavailable);
  }
  const parsed = z.array(sourceRowSchema).safeParse(rows);
  if (!parsed.success) {
    log.error({ event: "invalid_stored_tagging_source", errorCode: "INVALID_STORED_DATA" }, "invalid_stored_tagging_source");
    return err(invalidStored);
  }
  return ok(parsed.data);
}

/** The tagging source of one product of the current company; null when it does not exist. */
export async function readTaggingSource(productId: ProductId): Promise<Result<TaggingSource | null, PersistenceError | InvalidStoredData>> {
  const rows = await readSources(Prisma.sql`WHERE p.id = ${productId}::uuid`);
  if (!rows.success) return rows;
  return ok(rows.data[0] ? toSource(rows.data[0]) : null);
}

/** The products of the current company (hidden and inactive included) whose tagging is missing, has another source hash or another taxonomy version. */
export async function listProductsToTag(taxonomyVersion: string): Promise<Result<readonly ProductId[], PersistenceError | InvalidStoredData>> {
  const rows = await readSources(Prisma.sql`ORDER BY p."createdAt", p.id`);
  if (!rows.success) return rows;
  return ok(rows.data.filter((row) => {
    const { stored } = toSource(row);
    return !stored || stored.taxonomyVersion !== taxonomyVersion || stored.sourceHash !== tagSourceHash(row.name, row.photoIds as ImageId[]);
  }).map(({ id }) => id as ProductId));
}

const lockedRowSchema = z.array(z.object({ name: z.string() }));
const photoRowSchema = z.array(z.object({ imageId: z.uuid() }));

/**
 * Compare-and-set on the source hash, one tenant transaction: locks the product row `FOR SHARE` (a concurrent save waits the few milliseconds of the write),
 * recomputes the hash from the current name and photos and writes only when it is the one the tagging was computed from. No model call or image read happens here.
 */
export async function saveTagging(productId: ProductId, tagging: ProductTagging): Promise<Result<SaveOutcome, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  try {
    return await withinTransaction(async (): Promise<Result<SaveOutcome, PersistenceError | InvalidStoredData>> => {
      const locked = lockedRowSchema.safeParse(await prisma.$queryRaw<unknown[]>`SELECT name FROM "Product" WHERE id = ${productId}::uuid FOR SHARE`);
      if (!locked.success) return err(invalidStored);
      if (!locked.data[0]) return ok("product_gone");
      const photos = photoRowSchema.safeParse(await prisma.$queryRaw<unknown[]>`
        SELECT "imageId" FROM "ProductPhoto" WHERE "companyId" = ${companyId}::uuid AND "productId" = ${productId}::uuid ORDER BY position`);
      if (!photos.success) return err(invalidStored);
      if (tagSourceHash(locked.data[0].name, photos.data.map(({ imageId }) => imageId as ImageId)) !== tagging.sourceHash) return ok("superseded");
      const category = tagging.kind === "tagged" ? tagging.categoryId : null;
      await prisma.$executeRaw`
        INSERT INTO "ProductTagging" ("companyId", "productId", "taxonomyVersion", "outcome", "categoryId", "sourceHash", "taggedAt")
        VALUES (${companyId}::uuid, ${productId}::uuid, ${tagging.taxonomyVersion}, ${tagging.kind}::"ProductTaggingOutcome", ${category}, ${tagging.sourceHash}, now())
        ON CONFLICT ("companyId", "productId") DO UPDATE SET "taxonomyVersion" = EXCLUDED."taxonomyVersion", "outcome" = EXCLUDED."outcome",
          "categoryId" = EXCLUDED."categoryId", "sourceHash" = EXCLUDED."sourceHash", "taggedAt" = EXCLUDED."taggedAt"`;
      await prisma.$executeRaw`DELETE FROM "ProductTag" WHERE "companyId" = ${companyId}::uuid AND "productId" = ${productId}::uuid`;
      const tags = taggingTagIds(tagging);
      if (tags.length) await prisma.$executeRaw`
        INSERT INTO "ProductTag" ("companyId", "productId", "taxonomyId", "kind")
        SELECT ${companyId}::uuid, ${productId}::uuid, t.id, t.kind::"ProductTagKind"
        FROM unnest(${tags.map(({ taxonomyId }) => taxonomyId)}::text[], ${tags.map(({ kind }) => kind)}::text[]) AS t(id, kind)`;
      return ok("saved");
    });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_product_tagging", errorCode: "PERSISTENCE_UNAVAILABLE", companyId, productId, err: cause }, "unable_to_save_product_tagging");
    return err(unavailable);
  }
}
