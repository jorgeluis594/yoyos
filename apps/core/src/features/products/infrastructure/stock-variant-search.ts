import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { SearchStockVariantsError, StockSearchProduct } from "@core/src/features/products/application/search-stock-variants";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { loadAttributesOfProducts, savedVariantOrder } from "@core/src/features/products/infrastructure/variant-combinations";

/**
 * Products whose name or a variant's SKU contains the text (any product or variant status), by name, at most `limit`, each with every variant in saved order.
 * The two matches are separate subqueries joined with UNION so each can use its trigram index; the variants, stock and option values load in batched queries.
 */
export async function searchVariantsWithStock(scope: StockScope, search: string, limit: number): Promise<Result<readonly StockSearchProduct[], SearchStockVariantsError>> {
  try {
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    const { products, attributes } = await withinReadSnapshot(async () => {
      const ids = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT p.id FROM "Product" p WHERE p."companyId" = ${getCompanyId()}::uuid AND p.id IN (
          SELECT id FROM "Product" WHERE name ILIKE ${pattern} UNION SELECT "productId" FROM "ProductVariant" WHERE sku ILIKE ${pattern})
        ORDER BY p.name, p.id LIMIT ${limit}`);
      const productIds = ids.map((row) => row.id);
      const rows = await prisma.product.findMany({ where: { id: { in: productIds } }, include: { variants: { include: { stocks: { where: { warehouseId: { in: [...scope] } } } } } } });
      const order = new Map(productIds.map((id, index) => [id, index]));
      const bySavedOrder = await savedVariantOrder(productIds);
      return { products: rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map((row) => ({ ...row, variants: [...row.variants].sort(bySavedOrder) })),
        attributes: await loadAttributesOfProducts(productIds, false) };
    });
    const unitsOf = (stocks: readonly Readonly<{ quantity: bigint }>[]) => stocks.reduce((total, stock) => total + stock.quantity, 0n);
    const invalid = products.some((product) => product.variants.some((variant) => {
      const quantity = unitsOf(variant.stocks);
      return quantity < 0n || quantity > BigInt(Number.MAX_SAFE_INTEGER);
    }));
    if (invalid) {
      log.error({ event: "stock_variant_search_failed", companyId: getCompanyId(), errorCode: "INVALID_STORED_DATA" }, "stock_variant_search_failed");
      return err({ code: "INVALID_STORED_DATA", message: "Unable to search stock" });
    }
    return ok(products.map((product): StockSearchProduct => ({ id: product.id as ProductId, name: product.name, hidden: product.hidden,
      hasOptions: product.variants.some((variant) => Object.keys(attributes.get(variant.id) ?? {}).length > 0),
      variants: product.variants.map((variant) => ({ id: variant.id as VariantId, optionValues: Object.values(attributes.get(variant.id) ?? {}), sku: variant.sku,
        stock: Number(unitsOf(variant.stocks)), status: variant.status })) })));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "stock_variant_search_failed", companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "stock_variant_search_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to search stock" });
  }
}
