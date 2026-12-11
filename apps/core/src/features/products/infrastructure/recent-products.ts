import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { productNameKey } from "@core/src/features/products/domain/product-name-key";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductReadError } from "@core/src/features/products/application/repository";

export type TwinRequest = Readonly<{ name: string; options: readonly Readonly<{ name: string; values: readonly string[] }>[] }>;
export type RecentProduct = Readonly<{ id: string; name: string; createdAt: Date; options: readonly Readonly<{ name: string; values: readonly string[] }>[] }>;

const rowSchema = z.strictObject({
  id: z.uuid(), name: z.string(), createdAt: z.date(),
  options: z.array(z.strictObject({ name: z.string(), values: z.array(z.string()) })),
});

/** The products created since the cutoff with their options and values: one statement served by the `(companyId, createdAt)` index. */
export function recentProductsSql(companyId: string, since: Date): Prisma.Sql {
  return Prisma.sql`SELECT p.id::text AS id, p.name, p."createdAt",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('name', o.name, 'values', COALESCE((SELECT jsonb_agg(v.name ORDER BY v.position) FROM "ProductOptionValue" v WHERE v."companyId" = o."companyId" AND v."optionId" = o.id), '[]'::jsonb)) ORDER BY o.position)
        FROM "ProductOption" o WHERE o."companyId" = p."companyId" AND o."productId" = p.id), '[]'::jsonb) AS options
    FROM "Product" p WHERE p."companyId" = ${companyId}::uuid AND p."createdAt" >= ${since}`;
}

const optionsKey = (options: TwinRequest["options"]) => options.map((option) => `${productNameKey(option.name.trim())}:${option.values.map((value) => productNameKey(value.trim())).sort().join("|")}`).sort().join(";");

/** The product made since the cutoff with the same name (case and accents aside) and the same options and values, or null. Pure. */
export function findTwin(products: readonly RecentProduct[], request: TwinRequest, since: Date): ProductId | null {
  const name = productNameKey(request.name.trim());
  const options = optionsKey(request.options);
  const twin = products.find((product) => product.createdAt >= since && productNameKey(product.name.trim()) === name && optionsKey(product.options) === options);
  return twin ? twin.id as ProductId : null;
}

export async function findRecentTwin(request: TwinRequest, since: Date): Promise<Result<Readonly<{ productId: ProductId }> | null, ProductReadError>> {
  const companyId = getCompanyId();
  let rows: unknown[];
  try {
    rows = await prisma.$queryRaw<unknown[]>(recentProductsSql(companyId, since));
  } catch (cause) {
    if (transactionFailureStage(cause)) throw cause;
    log.error({ event: "product_read_persistence_failed", companyId, stage: "recent_products", err: cause }, "product_read_persistence_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read recent products" });
  }
  const parsed = z.array(rowSchema).safeParse(rows);
  if (!parsed.success) {
    log.error({ event: "invalid_stored_product_data", companyId, stage: "recent_products" }, "invalid_stored_product_data");
    return err({ code: "INVALID_STORED_DATA", message: "Stored product data is invalid" });
  }
  const twin = findTwin(parsed.data, request, since);
  return ok(twin ? { productId: twin } : null);
}
