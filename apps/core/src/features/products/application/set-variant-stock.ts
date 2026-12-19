import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { StockCount } from "@core/src/features/products/domain/stock-level";
import type { NewStockRow, StockCountSet, StockEngineMove } from "@core/src/features/products/domain/stock-movement";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";
import { applyStockMovements, type StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";

export type { StockCount };
export type SetVariantStockDependencies = StockWriterDependencies<ProductReadError>;

const unableToWrite = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" };

/** Product writes answer any refusal of the engine (a row missing or already there) as a persistence failure: validation already ran. */
async function applyProductMoves(moves: readonly StockEngineMove[], deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  const applied = await applyStockMovements(moves, deps);
  if (!applied.success) return applied;
  return applied.data.kind === "applied" ? ok(undefined) : err(unableToWrite);
}

/**
 * The only write of a seller's stock count. Runs inside the caller's transaction, after the caller locked the product row
 * and validated the counts; it opens no transaction and publishes nothing besides the movements it records.
 * Each count is a stock engine «set to N»: a `count_edit` of `new − current` for each count that changed (equal counts write nothing),
 * and `PERSISTENCE_UNAVAILABLE` without writing when a variant has no stock row.
 */
export function setVariantStock(input: Readonly<{ counts: readonly StockCount[] }>, access: ProductAccess, deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  return applyProductMoves(input.counts.map((count): StockCountSet => ({ variantId: count.variantId, setTo: count.stock as NonNegativeInteger, cause: { kind: "count_edit", userId: access.userId } })), deps);
}

/**
 * Creates the main-warehouse stock rows of new variants through the stock engine, inside the caller's transaction: «Stock inicial» for each row
 * above zero, nothing recorded for a row created with 0. `actor` is null for seeds.
 */
export function createVariantStock(rows: readonly Readonly<{ variantId: VariantId; quantity: number }>[], actor: UserId | null, deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  return applyProductMoves(rows.map((row): NewStockRow => ({ variantId: row.variantId, initial: row.quantity as NonNegativeInteger, cause: { kind: "initial_stock", userId: actor } })), deps);
}
