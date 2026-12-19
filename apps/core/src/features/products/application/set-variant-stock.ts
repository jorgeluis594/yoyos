import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { StockCount } from "@core/src/features/products/domain/stock-level";
import { planCountEdits } from "@core/src/features/products/domain/stock-movement";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";
import { distinctVariantIds, type StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";

export type { StockCount };
export type SetVariantStockDependencies = StockWriterDependencies<ProductReadError>;

/**
 * The only write of a seller's stock count. Runs inside the caller's transaction, after the caller locked the product row
 * and validated the counts; it opens no transaction and publishes nothing besides the movements it records.
 * Locks the stock rows, records a `count_edit` of `new − current` for each count that changed (equal counts write nothing),
 * and answers `PERSISTENCE_UNAVAILABLE` without writing when a variant has no stock row.
 */
export async function setVariantStock(input: Readonly<{ counts: readonly StockCount[] }>, access: ProductAccess, deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  if (!input.counts.length) return ok(undefined);
  const locked = await deps.lockStock(distinctVariantIds(input.counts));
  if (!locked.success) return locked;
  const plan = planCountEdits(input.counts, locked.data.quantities, access.userId);
  if (plan.found !== input.counts.length) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
  if (plan.change.counts.length === 0) return ok(undefined);
  const written = await deps.writeStock(locked.data.warehouseId, plan.change);
  return written.success ? ok(undefined) : written;
}
