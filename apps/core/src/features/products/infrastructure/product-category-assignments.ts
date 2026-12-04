import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { normalizeCategoryName, parseCategoryName, type Category, type CategoryId, type CategoryName, type NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { CategoriesForAssignment } from "@core/src/features/products/application/assign-categories";
import type { ProductReadError } from "@core/src/features/products/application/repository";

const categoryRowSchema = z.object({ id: z.uuid(), name: z.string().refine((name) => parseCategoryName(name).success) });
const lockedRowsSchema = z.object({ companyCount: z.number().int().nonnegative(), categories: z.array(categoryRowSchema.extend({ normalizedName: z.string() })) });

const isKnownFailure = (cause: unknown) => cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError;
const unavailable = (): ProductReadError => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to use product categories" });
const invalid = (): ProductReadError => ({ code: "INVALID_STORED_DATA", message: "Stored category is invalid" });

/** Database failures become results; a transaction timeout or lock conflict is the transaction wrapper's to report, so it is rethrown. */
async function guarded<T>(operation: string, work: () => Promise<Result<T, ProductReadError>>): Promise<Result<T, ProductReadError>> {
  try {
    return await work();
  } catch (cause) {
    if (!isKnownFailure(cause) || transactionFailureStage(cause)) throw cause;
    log.error({ event: "unable_to_use_product_categories", operation, err: cause }, "unable_to_use_product_categories");
    return err(unavailable());
  }
}

const toCategory = (row: z.infer<typeof categoryRowSchema>): Category => ({ id: row.id as CategoryId, name: row.name as CategoryName });

/**
 * One statement: the matching categories locked `FOR KEY SHARE` (a concurrent delete waits for this save) and the company's count.
 * `FOR KEY SHARE` cannot sit in a select with an aggregate, so the lock is in a CTE and the count drives the single row that always comes back.
 */
export const findCategoriesForAssignment = (ids: readonly CategoryId[], normalizedNames: readonly NormalizedCategoryName[]) => guarded<CategoriesForAssignment>("find_for_assignment", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`
    WITH locked AS (
      SELECT id, name, "normalizedName" FROM "ProductCategory"
      WHERE id = ANY(${[...ids]}::uuid[]) OR "normalizedName" = ANY(${[...normalizedNames]}::text[])
      FOR KEY SHARE)
    SELECT (SELECT count(*)::int FROM "ProductCategory") AS "companyCount",
           coalesce((SELECT json_agg(locked) FROM locked), '[]'::json) AS categories`;
  const parsed = lockedRowsSchema.safeParse(rows[0]);
  if (!parsed.success) { log.error({ event: "invalid_stored_product_category" }, "invalid_stored_product_category"); return err(invalid()); }
  const categories = parsed.data.categories.map(toCategory);
  return ok({
    byId: new Map(categories.map((category) => [category.id, category] as const)),
    byNormalizedName: new Map(categories.map((category) => [normalizeCategoryName(category.name), category] as const)),
    companyCount: parsed.data.companyCount,
  });
});

/** The product's categories in position order: the first is the main one. */
export const readProductCategories = (productId: ProductId) => guarded<readonly Category[]>("read_product_categories", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`
    SELECT c.id, c.name FROM "ProductCategoryAssignment" a
    JOIN "ProductCategory" c ON c."companyId" = a."companyId" AND c.id = a."categoryId"
    WHERE a."productId" = ${productId}::uuid ORDER BY a.position`;
  const parsed = rows.map((row) => categoryRowSchema.safeParse(row));
  if (parsed.some((row) => !row.success)) { log.error({ event: "invalid_stored_product_category" }, "invalid_stored_product_category"); return err(invalid()); }
  return ok(parsed.flatMap((row) => row.success ? [toCategory(row.data)] : []));
});

/** Positions 0…n−1 in the order given. The default `companyId` comes from the tenant context. */
export const insertProductCategories = (productId: ProductId, categoryIds: readonly CategoryId[]) => guarded<void>("insert_assignments", async () => {
  if (!categoryIds.length) return ok(undefined);
  const values = Prisma.join(categoryIds.map((id, position) => Prisma.sql`(${productId}::uuid, ${id}::uuid, ${position})`));
  await prisma.$executeRaw`INSERT INTO "ProductCategoryAssignment" ("productId", "categoryId", position) VALUES ${values}`;
  return ok(undefined);
});

/** Replaces the whole list; the caller holds the product row lock, so two saves of one product serialize. */
export const replaceProductCategories = (productId: ProductId, categoryIds: readonly CategoryId[]) => guarded<void>("replace_assignments", async () => {
  await prisma.$executeRaw`DELETE FROM "ProductCategoryAssignment" WHERE "productId" = ${productId}::uuid`;
  const inserted = await insertProductCategories(productId, categoryIds);
  return inserted;
});
