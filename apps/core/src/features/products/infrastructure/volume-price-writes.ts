import { Prisma } from "@prisma/client";
import type { VolumePrice } from "@shared/volume-prices";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const decimal = (amount: number) => new Prisma.Decimal(amount.toString());

/**
 * Replaces the whole tier list of every variant in `replace` with one statement, whatever the number of variants: the sent tiers are upserted
 * and every other minimum of those variants is deleted. The two touch disjoint keys, so one statement is safe; `[]` only deletes.
 * Call it inside the editing transaction, under the product row lock, after the variant rows it references exist. Errors reach the caller's boundary.
 */
export async function replaceVolumePrices(productId: ProductId, replace: ReadonlyMap<VariantId, readonly VolumePrice[]>): Promise<void> {
  if (replace.size === 0) return;
  const companyId = getCompanyId();
  const replaced = [...replace.keys()];
  const sent = [...replace].flatMap(([variantId, tiers]) => tiers.map((tier) => Prisma.sql`(${variantId}::uuid, ${tier.minQuantity}::int, ${decimal(tier.unitPrice.amount)}::numeric)`));
  if (sent.length === 0) {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM "ProductVariantVolumePrice" WHERE "companyId" = ${companyId}::uuid AND "variantId" = ANY(${replaced}::uuid[])`);
    return;
  }
  await prisma.$executeRaw(Prisma.sql`WITH sent(v, q, p) AS (VALUES ${Prisma.join(sent)}),
    up AS (
      INSERT INTO "ProductVariantVolumePrice" ("companyId", "productId", "variantId", "minQuantity", "unitPrice")
      SELECT ${companyId}::uuid, ${productId}::uuid, v, q, p FROM sent
      ON CONFLICT ("companyId", "variantId", "minQuantity") DO UPDATE SET "unitPrice" = EXCLUDED."unitPrice"
    )
    DELETE FROM "ProductVariantVolumePrice" t
    WHERE t."companyId" = ${companyId}::uuid AND t."variantId" = ANY(${replaced}::uuid[])
      AND NOT EXISTS (SELECT 1 FROM sent WHERE sent.v = t."variantId" AND sent.q = t."minQuantity")`);
}
