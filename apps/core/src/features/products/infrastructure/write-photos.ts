import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { WritePhoto } from "@core/src/features/products/application/edit-product-for-assistant";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { readPhotoSources } from "@core/src/features/products/infrastructure/photo-sources";

/** The product's general photos in gallery order with the storage key and the link each came from: the one `readPhotoSources` statement. */
export async function readWritePhotos(productId: ProductId): Promise<Result<readonly WritePhoto[], ProductReadError>> {
  const rows = await readPhotoSources([productId]);
  if (!rows.success) return err({ code: "INVALID_STORED_DATA", message: rows.error.message });
  return ok(rows.data.map((row) => ({ imageId: row.imageId, storageKey: row.storageKey, sourceUrl: row.sourceUrl, placement: { kind: "general" as const, position: row.position } })));
}
