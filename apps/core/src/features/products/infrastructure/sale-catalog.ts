import { Prisma } from "@prisma/client";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { findSellableVariants, unreadableCatalog, type SaleVariant } from "@core/src/features/products/infrastructure/order-stock";
import { savedVariantOrder } from "@core/src/features/products/infrastructure/variant-combinations";

/** Products of one part of the sale screen's catalog (initial value, adjustable). */
export const saleCatalogPageSize = 40;

export type SaleOption = Readonly<{ name: string; values: readonly string[] }>;
export type SaleCatalogProduct = Readonly<{
  productId: ProductId; name: string; imageId: string | null;
  /** In saved order, with only the values some sellable variant has. */
  options: readonly SaleOption[];
  variants: readonly SaleVariant[];
}>;
/** `next` is the product to continue after; `null` on the last part. */
export type SaleCatalogPage = Readonly<{ products: readonly SaleCatalogProduct[]; next: ProductId | null }>;
export type SaleCatalogCriteria = Readonly<{ text: string; categoryId: CategoryId | null; after: ProductId | null }>;
export type SaleCatalogError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

type ProductRow = Readonly<{ id: string; name: string; imageId: string | null }>;

/** An active product with an active variant: what the in-store sale can sell, hidden products included. */
const sellable = Prisma.sql`p."companyId" = v."companyId" AND p.id = v."productId" AND p.status = 'active' AND v.status = 'active'`;

/** One more product than the part holds, to know whether there are more. */
function readProducts({ text, categoryId, after }: SaleCatalogCriteria) {
  const query = text.trim();
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const company = Prisma.sql`${getCompanyId()}::uuid`;
  return prisma.$queryRaw<ProductRow[]>(Prisma.sql`SELECT p.id, p.name, f."imageId" FROM "Product" p
    LEFT JOIN "ProductPhoto" f ON f."companyId" = p."companyId" AND f."productId" = p.id AND f.position = 0
    WHERE p."companyId" = ${company}
      AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE ${sellable})
      ${query ? Prisma.sql`AND (p.name ILIKE ${pattern} OR EXISTS (SELECT 1 FROM "ProductVariant" v WHERE ${sellable} AND v.sku ILIKE ${pattern}))` : Prisma.empty}
      ${categoryId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "ProductCategoryAssignment" a WHERE a."companyId" = p."companyId" AND a."productId" = p.id AND a."categoryId" = ${categoryId}::uuid)` : Prisma.empty}
      ${after ? Prisma.sql`AND (p.name, p.id) > (SELECT l.name, l.id FROM "Product" l WHERE l."companyId" = ${company} AND l.id = ${after}::uuid)` : Prisma.empty}
    ORDER BY p.name, p.id LIMIT ${saleCatalogPageSize + 1}`);
}

/** The option values in saved order, one row per value some sellable variant of these products has. */
async function readOptions(productIds: readonly string[]): Promise<ReadonlyMap<string, readonly SaleOption[]>> {
  const rows = await prisma.$queryRaw<{ productId: string; name: string; values: string[] }[]>(Prisma.sql`
    SELECT o."productId", o.name, array_agg(x.name::text ORDER BY x.position) AS values
    FROM "ProductOption" o
    JOIN "ProductOptionValue" x ON x."companyId" = o."companyId" AND x."optionId" = o.id
    WHERE o."companyId" = ${getCompanyId()}::uuid AND o."productId" = ANY(${[...productIds]}::uuid[])
      AND EXISTS (SELECT 1 FROM "ProductVariantOptionValue" l
        JOIN "ProductVariant" v ON v."companyId" = l."companyId" AND v.id = l."variantId" AND v.status = 'active'
        WHERE l."companyId" = x."companyId" AND l."optionId" = x."optionId" AND l."valueId" = x.id)
    GROUP BY o."productId", o.id, o.name, o.position ORDER BY o."productId", o.position`);
  return Map.groupBy(rows.map(({ productId, name, values }) => ({ productId, name, values })), (row) => row.productId);
}

/**
 * One part of the products the in-store sale can sell, A–Z, filtered by category and by a text in the name or the code of a variant.
 * A product comes with all its sellable variants, whichever matched, and the stock of the scope.
 */
export async function readSaleCatalog(scope: StockScope, criteria: SaleCatalogCriteria): Promise<Result<SaleCatalogPage, SaleCatalogError>> {
  try {
    return await withinReadSnapshot(async () => {
      const found = await readProducts(criteria);
      const page = found.slice(0, saleCatalogPageSize);
      if (!page.length) return ok({ products: [], next: null });
      const productIds = page.map((product) => product.id);
      const ids = await prisma.productVariant.findMany({ where: { companyId: getCompanyId() ?? "", productId: { in: productIds }, status: "active" }, select: { id: true } });
      const variants = await findSellableVariants(scope, ids.map(({ id }) => id));
      if (!variants.success) return variants;
      const options = await readOptions(productIds);
      const bySavedOrder = await savedVariantOrder(productIds);
      const byProduct = Map.groupBy(variants.data, (variant) => variant.productId);
      return ok({
        products: page.map((product) => ({ productId: product.id as ProductId, name: product.name, imageId: product.imageId,
          options: (options.get(product.id) ?? []).map(({ name, values }) => ({ name, values })),
          variants: [...byProduct.get(product.id) ?? []].sort((a, b) => bySavedOrder({ id: a.variantId }, { id: b.variantId })) })),
        next: found.length > saleCatalogPageSize ? page.at(-1)!.id as ProductId : null,
      });
    });
  } catch (cause) { return unreadableCatalog(cause, "unable_to_read_sale_catalog"); }
}

/** The categories with something to sell in the store, unordered. */
export async function readSaleCategories(): Promise<Result<readonly Readonly<{ id: CategoryId; name: string }>[], SaleCatalogError>> {
  try {
    return ok(await prisma.$queryRaw<{ id: CategoryId; name: string }[]>(Prisma.sql`SELECT c.id, c.name FROM "ProductCategory" c
      WHERE c."companyId" = ${getCompanyId()}::uuid AND EXISTS (SELECT 1 FROM "ProductCategoryAssignment" a
        JOIN "Product" p ON p."companyId" = a."companyId" AND p.id = a."productId"
        JOIN "ProductVariant" v ON ${sellable}
        WHERE a."companyId" = c."companyId" AND a."categoryId" = c.id)`));
  } catch (cause) { return unreadableCatalog(cause, "unable_to_read_sale_categories"); }
}
