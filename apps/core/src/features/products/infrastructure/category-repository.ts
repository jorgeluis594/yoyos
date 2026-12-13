import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { parseCategoryName, type Category, type CategoryId, type CategoryName, type CategoryWithCount, type NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { NewCategory } from "@core/src/features/products/application/create-category";
import type { CategoryNameTaken } from "@core/src/features/products/application/rename-category";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { isDuplicateCategoryName } from "@core/src/features/products/infrastructure/prisma-errors";

// The domain rule, not `.max(40)`: Zod counts UTF-16 units, the rule and the column count code points.
const categoryRowSchema = z.object({ id: z.uuid(), name: z.string().refine((name) => parseCategoryName(name).success) });
const countedRowSchema = categoryRowSchema.extend({ productCount: z.number().int().nonnegative() });

const isKnownFailure = (cause: unknown) => cause instanceof Prisma.PrismaClientKnownRequestError || cause instanceof Prisma.PrismaClientUnknownRequestError || cause instanceof Prisma.PrismaClientInitializationError;
const unavailable = (): ProductReadError => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read categories" });
const invalidStored = (): ProductReadError => ({ code: "INVALID_STORED_DATA", message: "Stored category is invalid" });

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

function parseCategory(row: unknown): Result<Category, ProductReadError> {
  const parsed = categoryRowSchema.safeParse(row);
  if (!parsed.success) { log.error({ event: "invalid_stored_product_category" }, "invalid_stored_product_category"); return err(invalidStored()); }
  return ok({ id: parsed.data.id as CategoryId, name: parsed.data.name as CategoryName });
}

/** Every category of the company with the products it holds, hidden and inactive included. Unordered: the use case sorts. */
export const readCategories = () => guarded("list", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`
    SELECT c.id, c.name, count(a."productId")::int AS "productCount"
    FROM "ProductCategory" c
    LEFT JOIN "ProductCategoryAssignment" a ON a."companyId" = c."companyId" AND a."categoryId" = c.id
    GROUP BY c.id, c.name`;
  const parsed = rows.map((row) => countedRowSchema.safeParse(row));
  if (parsed.some((row) => !row.success)) { log.error({ event: "invalid_stored_product_category" }, "invalid_stored_product_category"); return err(invalidStored()); }
  return ok(parsed.flatMap((row) => row.success ? [{ id: row.data.id as CategoryId, name: row.data.name as CategoryName, productCount: row.data.productCount } satisfies CategoryWithCount] : []));
});

export const findCategoryByNormalizedName = (normalizedName: NormalizedCategoryName) => guarded("find", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`SELECT id, name FROM "ProductCategory" WHERE "normalizedName" = ${normalizedName}`;
  return rows.length ? parseCategory(rows[0]) : ok(null);
});

export const findOtherCategoryByNormalizedName = (normalizedName: NormalizedCategoryName, exceptId: CategoryId) => guarded("find_other", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`SELECT id, name FROM "ProductCategory" WHERE "normalizedName" = ${normalizedName} AND id <> ${exceptId}::uuid`;
  return rows.length ? parseCategory(rows[0]) : ok(null);
});

export const countCategories = () => guarded("count", async () => {
  const rows = await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM "ProductCategory"`;
  return ok(rows[0]?.count ?? 0);
});

/** `INSERT … ON CONFLICT DO NOTHING`: `null` when another category already holds the normalized name. The default `companyId` comes from the tenant context. */
export const insertCategory = (category: NewCategory) => guarded("insert", async () => {
  const rows = await prisma.$queryRaw<unknown[]>`
    INSERT INTO "ProductCategory" (id, name, "normalizedName", "createdAt", "updatedAt")
    VALUES (${category.id}::uuid, ${category.name}, ${category.normalizedName}, ${category.now}, ${category.now})
    ON CONFLICT ("companyId", "normalizedName") DO NOTHING
    RETURNING id, name`;
  return rows.length ? parseCategory(rows[0]) : ok(null);
});

/**
 * One `INSERT … ON CONFLICT DO NOTHING RETURNING` for several names (the product save of T5); names that conflicted are read once more by normalized name,
 * so a concurrent creation of the same name answers the category the other transaction committed.
 */
export const insertCategories = (categories: readonly NewCategory[]) => guarded("insert_many", async () => {
  if (!categories.length) return ok<readonly Category[]>([]);
  const values = Prisma.join(categories.map((category) => Prisma.sql`(${category.id}::uuid, ${category.name}, ${category.normalizedName}, ${category.now}, ${category.now})`));
  const inserted = await prisma.$queryRaw<unknown[]>`
    INSERT INTO "ProductCategory" (id, name, "normalizedName", "createdAt", "updatedAt") VALUES ${values}
    ON CONFLICT ("companyId", "normalizedName") DO NOTHING
    RETURNING id, name`;
  const created = inserted.map(parseCategory);
  const failed = created.find((row) => !row.success);
  if (failed && !failed.success) return err(failed.error);
  const createdNames = new Set(created.flatMap((row) => row.success ? [row.data.id] : []));
  const missing = categories.filter((category) => !createdNames.has(category.id));
  if (!missing.length) return ok(created.flatMap((row) => row.success ? [row.data] : []));
  const conflicted = await prisma.$queryRaw<unknown[]>`SELECT id, name FROM "ProductCategory" WHERE "normalizedName" = ANY(${missing.map((category) => category.normalizedName)}::text[])`;
  const rereads = conflicted.map(parseCategory);
  const bad = rereads.find((row) => !row.success);
  if (bad && !bad.success) return err(bad.error);
  return ok([...created, ...rereads].flatMap((row) => row.success ? [row.data] : []));
});

/** Writes `name` and `normalizedName` together. Zero rows: `null`. A unique violation is the concurrent fallback: another tab took the name between the pre-read and this update. */
export const updateCategoryName = async (change: Readonly<{ id: CategoryId; name: CategoryName; normalizedName: NormalizedCategoryName; now: Date }>): Promise<Result<Category | null, ProductReadError | CategoryNameTaken>> => {
  try {
    const rows = await prisma.$queryRaw<unknown[]>`
      UPDATE "ProductCategory" SET name = ${change.name}, "normalizedName" = ${change.normalizedName}, "updatedAt" = ${change.now}
      WHERE id = ${change.id}::uuid RETURNING id, name`;
    return rows.length ? parseCategory(rows[0]) : ok(null);
  } catch (cause) {
    if (isDuplicateCategoryName(cause)) return err({ code: "CATEGORY_NAME_TAKEN", message: "Category name is already used" });
    if (!isKnownFailure(cause) || transactionFailureStage(cause)) throw cause;
    log.error({ event: "unable_to_use_product_categories", operation: "rename", err: cause }, "unable_to_use_product_categories");
    return err(unavailable());
  }
};

/**
 * Removes the assignments (counting them in one row) and then the category. The schema cascade stays for any other path. `null`: the category did not exist.
 * The category row is locked `FOR UPDATE` before its assignments are deleted, the order a product save takes them in (`FOR KEY SHARE` on the category, then its own assignments),
 * so a delete waits for a save that references the category instead of deadlocking with it.
 */
export const deleteCategoryWithAssignments = (id: CategoryId) => guarded("delete", async () => {
  const counted = await prisma.$queryRaw<{ count: number }[]>`
    WITH locked AS (SELECT id FROM "ProductCategory" WHERE id = ${id}::uuid FOR UPDATE),
         d AS (DELETE FROM "ProductCategoryAssignment" WHERE "categoryId" IN (SELECT id FROM locked) RETURNING 1)
    SELECT (SELECT count(*) FROM d)::int AS count`;
  const deleted = await prisma.$queryRaw<unknown[]>`DELETE FROM "ProductCategory" WHERE id = ${id}::uuid RETURNING id`;
  return ok(deleted.length ? counted[0]?.count ?? 0 : null);
});
