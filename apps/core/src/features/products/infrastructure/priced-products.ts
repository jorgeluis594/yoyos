import { Prisma } from "@prisma/client";
import { currencies, type Currency } from "@shared/money";
import { getCompanyId, prisma, withinReadSnapshot } from "@core/src/shared/infrastructure/persistance";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";
import { productMatchesText } from "@core/src/features/products/infrastructure/product-text-match";
import { loadAttributesOfProducts, savedVariantOrder } from "@core/src/features/products/infrastructure/variant-combinations";

function currencyOf(value: string): Currency {
  const found = currencies.find((currency) => currency === value);
  if (!found) throw new Error("Stored product currency is not supported");
  return found;
}

/** The products with these ids, by name, with the prices of their active variants. Ids without a product have no entry. Database failures are thrown. */
export async function findPricedProducts(ids: readonly string[]): Promise<readonly PricedProduct[]> {
  if (ids.length === 0) return [];
  const { rows, order, attributes } = await withinReadSnapshot(async () => ({
    rows: await prisma.product.findMany({
      where: { id: { in: [...ids] } }, orderBy: [{ name: "asc" }, { id: "asc" }],
      include: { variants: { where: { status: "active" }, include: { volumePrices: { orderBy: { minQuantity: "asc" } } } } },
    }),
    order: await savedVariantOrder(ids),
    attributes: await loadAttributesOfProducts(ids, true),
  }));
  return rows.map((row): PricedProduct => {
    const currency = currencyOf(row.currency);
    const money = (amount: Prisma.Decimal) => ({ amount: amount.toNumber(), currency });
    return {
      id: row.id as ProductId, name: row.name, hidden: row.hidden, sellable: row.status === "active" && row.variants.length > 0,
      variants: [...row.variants].sort(order).map((variant) => ({
        label: Object.values(attributes.get(variant.id) ?? {}).join(" / "), salePrice: money(variant.salePrice),
        volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) })),
      })),
    };
  });
}

/** Sellable products, hidden ones included, whose name or a variant's SKU contains the text, by name, at most `limit`. */
export async function searchPricedProducts(search: string, limit: number): Promise<readonly PricedProduct[]> {
  const found = await withinReadSnapshot(() => prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT p.id FROM "Product" p
    WHERE p."companyId" = ${getCompanyId()}::uuid AND p.status = 'active' AND ${productMatchesText(search)}
      AND EXISTS (SELECT 1 FROM "ProductVariant" av WHERE av."companyId" = p."companyId" AND av."productId" = p.id AND av.status = 'active')
    ORDER BY p.name, p.id LIMIT ${limit}`));
  return findPricedProducts(found.map((row) => row.id));
}
