import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { isCurrency, type Currency } from "@shared/money";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import type { VariantStockCriteria, VariantStockItem, VariantStockRepository } from "@core/src/features/products/application/list-variants-by-stock-level";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { atStockLevel } from "@core/src/features/products/infrastructure/stock-level-condition";
import { loadAttributesOfVariants } from "@core/src/features/products/infrastructure/variant-combinations";
import { stockIn } from "@core/src/features/products/infrastructure/warehouse-repository";
import type { StockScope } from "@core/src/features/products/domain/warehouse";

const decimal = z.string().regex(/^\d+(\.\d+)?$/).transform(Number).pipe(z.number().finite());
const safeInteger = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().refine(Number.isSafeInteger, "outside the supported range"));
const pageRowSchema = z.strictObject({ ids: z.array(z.uuid()), total: z.number().int().min(0) });
const variantRowSchema = z.strictObject({ id: z.uuid(), productId: z.uuid(), name: z.string(), hidden: z.boolean(),
  currency: z.custom<Currency>(isCurrency, "Stored currency is invalid"), sku: z.string().nullable(), salePrice: decimal, stock: safeInteger,
  categories: z.array(z.string()) });
const countRowSchema = z.strictObject({ soldOut: z.number().int().min(0), low: z.number().int().min(0) });

/** Every variant once (`v`) with its units added up over the warehouses of `scope` (`s`); variants of hidden products count. */
const variantsWithStock = (scope: StockScope) => Prisma.sql`"ProductVariant" v CROSS JOIN ${stockIn(scope)}`;
const activeOf = (companyId: string) => Prisma.sql`v."companyId" = ${companyId}::uuid AND v.status = 'active'`;

/** The ids of one page and the total, newest product first and then the saved order of its variants. */
function pageSql(companyId: string, scope: StockScope, { level, search, categoryId, page, pageSize }: VariantStockCriteria): Prisma.Sql {
  const conditions = [activeOf(companyId), atStockLevel(level)];
  const pattern = search && `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  if (pattern) conditions.push(Prisma.sql`(p.name ILIKE ${pattern} OR v.sku ILIKE ${pattern})`);
  if (categoryId) conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM "ProductCategoryAssignment" a
    WHERE a."companyId" = p."companyId" AND a."productId" = p.id AND a."categoryId" = ${categoryId}::uuid)`);
  // The saved order is computed in one grouped join over the matching variants, not once per variant.
  return Prisma.sql`WITH matching AS (SELECT v.id, v."productId", p."createdAt" FROM ${variantsWithStock(scope)}
      JOIN "Product" p ON p."companyId" = v."companyId" AND p.id = v."productId"
      WHERE ${Prisma.join(conditions, " AND ")}),
    ordered AS (SELECT m.id, m."productId", m."createdAt",
        coalesce(array_agg(ov.position ORDER BY o.position) FILTER (WHERE ov.id IS NOT NULL), '{}') AS keys
      FROM matching m
      LEFT JOIN "ProductVariantOptionValue" l ON l."companyId" = ${companyId}::uuid AND l."variantId" = m.id
      LEFT JOIN "ProductOption" o ON o."companyId" = l."companyId" AND o."productId" = l."productId" AND o.id = l."optionId"
      LEFT JOIN "ProductOptionValue" ov ON ov."companyId" = l."companyId" AND ov."optionId" = l."optionId" AND ov.id = l."valueId"
      GROUP BY m.id, m."productId", m."createdAt")
    SELECT ARRAY(SELECT id::text FROM ordered ORDER BY "createdAt" DESC, "productId", keys, id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}) AS ids,
      (SELECT count(*)::int FROM matching) AS total`;
}

function rowsSql(companyId: string, scope: StockScope, ids: readonly string[]): Prisma.Sql {
  return Prisma.sql`SELECT v.id::text AS id, p.id::text AS "productId", p.name, p.hidden, p.currency, v.sku,
      v."salePrice"::text AS "salePrice", s.quantity::text AS stock,
      ARRAY(SELECT c.name FROM "ProductCategoryAssignment" a
        JOIN "ProductCategory" c ON c."companyId" = a."companyId" AND c.id = a."categoryId"
        WHERE a."companyId" = p."companyId" AND a."productId" = p.id ORDER BY a.position) AS categories
    FROM ${variantsWithStock(scope)}
    JOIN "Product" p ON p."companyId" = v."companyId" AND p.id = v."productId"
    WHERE ${activeOf(companyId)} AND v.id = ANY(${[...ids]}::uuid[])`;
}

function countSql(companyId: string, scope: StockScope): Prisma.Sql {
  return Prisma.sql`SELECT (count(*) FILTER (WHERE ${atStockLevel("sold_out")}))::int AS "soldOut",
      (count(*) FILTER (WHERE ${atStockLevel("low")}))::int AS low
    FROM ${variantsWithStock(scope)} WHERE ${activeOf(companyId)}`;
}

class InvalidStoredVariantError extends Error {}

async function read<Row>(statement: Prisma.Sql, schema: z.ZodType<Row>): Promise<Row[]> {
  const parsed = z.array(schema).safeParse(await prisma.$queryRaw<unknown[]>(statement));
  if (!parsed.success) throw new InvalidStoredVariantError(parsed.error.issues[0]?.message ?? "invalid row");
  return parsed.data;
}

function failure(operation: "list" | "count", error: unknown) {
  const code: ProductReadError["code"] = error instanceof InvalidStoredVariantError ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE";
  log.error({ event: "variant_stock_read_failed", companyId: getCompanyId(), operation, errorCode: code, err: error }, "variant_stock_read_failed");
  return err<ProductReadError>({ code, message: code === "INVALID_STORED_DATA" ? "Stored product data is invalid" : "Unable to read variant stock" });
}

/** The stock level reads whose units add up the warehouses of `scope`. */
export const variantStockRepositoryIn = (scope: StockScope): VariantStockRepository => ({
  async list(criteria) {
    const companyId = getCompanyId();
    try {
      return await withinReadSnapshot(async () => {
        const [{ ids, total }] = await read(pageSql(companyId, scope, criteria), pageRowSchema);
        const rows = ids.length ? await read(rowsSql(companyId, scope, ids), variantRowSchema) : [];
        const attributes = await loadAttributesOfVariants(ids);
        const byId = new Map(rows.map((row) => [row.id, row] as const));
        const items = ids.flatMap((id) => byId.get(id) ?? []).map((row): VariantStockItem => ({ id: row.id as VariantId, productId: row.productId as ProductId,
          productName: row.name, hidden: row.hidden, values: Object.values(attributes.get(row.id) ?? {}), categories: row.categories, sku: row.sku,
          salePrice: { amount: row.salePrice, currency: row.currency }, stock: row.stock }));
        return ok({ items, page: criteria.page, pageSize: criteria.pageSize, total });
      });
    } catch (error) {
      return failure("list", error);
    }
  },
  async count() {
    try {
      const [counts] = await read(countSql(getCompanyId(), scope), countRowSchema);
      return ok(counts);
    } catch (error) {
      return failure("count", error);
    }
  },
});
