import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Currency } from "@shared/money";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import type { CategoryId, CategoryName, NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { AssistantReadError } from "@core/src/features/products/application/assistant-read";
import type { StoredAssistantCategory } from "@core/src/features/products/application/search-for-assistant";
import type { AssistantCategory } from "@core/src/features/products/application/list-categories-for-assistant";
import { read } from "@core/src/features/products/infrastructure/product-search-repository";

const storedCategoryRowSchema = z.strictObject({ id: z.uuid(), name: z.string(), normalizedName: z.string() });
const productCategoryRowSchema = z.strictObject({ name: z.string() });
const categoryCountsRowSchema = z.strictObject({ name: z.string(), productCount: z.number().int().min(0), catalogCount: z.number().int().min(0) });

/** Every category of the company, for the `categoria` lookup. At most 100 rows (the company limit, which two simultaneous creates can exceed by one). */
export function companyCategoriesSql(companyId: string): Prisma.Sql {
  return Prisma.sql`SELECT id::text AS id, name, "normalizedName" FROM "ProductCategory" WHERE "companyId" = ${companyId}::uuid LIMIT 101`;
}

/** The names of one product's categories, main first. Primary key prefix of the assignment table. */
export function productCategoriesSql(companyId: string, productId: string): Prisma.Sql {
  return Prisma.sql`SELECT c.name FROM "ProductCategoryAssignment" a
    JOIN "ProductCategory" c ON c."companyId" = a."companyId" AND c.id = a."categoryId"
    WHERE a."companyId" = ${companyId}::uuid AND a."productId" = ${productId}::uuid ORDER BY a.position`;
}

/** Each category with all its products and those offered in the store currency (not hidden, active, with an active variant: the predicate of the public catalog). */
export function categoryCountsSql(companyId: string, currency: Currency): Prisma.Sql {
  return Prisma.sql`WITH offered AS (
      SELECT p.id FROM "Product" p
      WHERE p."companyId" = ${companyId}::uuid AND p.status = 'active' AND NOT p.hidden AND p.currency = ${currency}
        AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active'))
    SELECT c.name, count(a."productId")::int AS "productCount", count(o.id)::int AS "catalogCount"
    FROM "ProductCategory" c
    LEFT JOIN "ProductCategoryAssignment" a ON a."companyId" = c."companyId" AND a."categoryId" = c.id
    LEFT JOIN offered o ON o.id = a."productId"
    WHERE c."companyId" = ${companyId}::uuid
    GROUP BY c.id, c.name`;
}

export async function readAssistantCategories(): Promise<Result<readonly StoredAssistantCategory[], AssistantReadError>> {
  const rows = await read("categories", companyCategoriesSql(getCompanyId()), storedCategoryRowSchema);
  if (!rows.success) return rows;
  return ok(rows.data.map((row) => ({ id: row.id as CategoryId, name: row.name as CategoryName, normalizedName: row.normalizedName as NormalizedCategoryName })));
}

export async function readAssistantProductCategories(productId: ProductId): Promise<Result<readonly string[], AssistantReadError>> {
  const rows = await read("product_categories", productCategoriesSql(getCompanyId(), productId), productCategoryRowSchema);
  return rows.success ? ok(rows.data.map((row) => row.name)) : rows;
}

export async function readAssistantCategoryCounts(currency: Currency): Promise<Result<readonly AssistantCategory[], AssistantReadError>> {
  return read("category_counts", categoryCountsSql(getCompanyId(), currency), categoryCountsRowSchema);
}
