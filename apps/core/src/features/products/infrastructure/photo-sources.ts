import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";

export type PhotoSourceRow = Readonly<{ productId: string; imageId: string; position: number; storageKey: string; sourceUrl: string | null }>;
export type InvalidPhotoRow = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

const photoRowSchema = z.strictObject({
  productId: z.uuid(),
  imageId: z.uuid(),
  position: z.number().int().nonnegative(),
  storageKey: z.string().min(1),
  sourceUrl: z.string().nullable(),
});

/**
 * The general photos of the given products, in gallery order, with the storage key and the link each image was imported from:
 * one `ProductPhoto JOIN Image` statement with the company in both filters, whatever the number of products.
 * It is its own entry and never part of `readProducts`, so the form, the catalog and POS pay nothing for the extra column.
 */
export async function readPhotoSources(productIds: readonly string[]): Promise<Result<readonly PhotoSourceRow[], InvalidPhotoRow>> {
  if (productIds.length === 0) return ok([]);
  const companyId = getCompanyId();
  const rows = await prisma.$queryRaw<unknown[]>`
    SELECT p."productId", p."imageId", p."position", i."storageKey", i."sourceUrl"
    FROM "ProductPhoto" p
    JOIN "Image" i ON i."companyId" = p."companyId" AND i."id" = p."imageId"
    WHERE p."companyId" = ${companyId}::uuid AND i."companyId" = ${companyId}::uuid AND p."productId" = ANY(${[...productIds]}::uuid[])
    ORDER BY p."productId", p."position"`;
  const parsed = z.array(photoRowSchema).safeParse(rows);
  if (!parsed.success) {
    log.error({ event: "product_photo_row_invalid", errorCode: "INVALID_STORED_DATA" }, "product_photo_row_invalid");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored product photo" });
  }
  return ok(parsed.data);
}
