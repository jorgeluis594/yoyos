import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { StockCount } from "@core/src/features/products/domain/stock-level";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { NewStockRow, StockCountSet, StockEngineMove } from "@core/src/features/products/domain/stock-movement";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";
import { applyStockMovements, type StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";

export type { StockCount };
export type SetVariantStockDependencies = StockWriterDependencies<ProductReadError>;

const unableToWrite = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" };

/** Product writes answer any refusal of the engine (a row missing or already there) as a persistence failure: validation already ran. */
async function applyProductMoves(warehouseId: WarehouseId | null, moves: readonly StockEngineMove[], deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  if (moves.length === 0) return ok(undefined);
  // Whoever builds the request names the warehouse whenever it holds a count.
  if (!warehouseId) return err(unableToWrite);
  const applied = await applyStockMovements(warehouseId, moves, deps);
  if (!applied.success) return applied;
  return applied.data.kind === "applied" ? ok(undefined) : err(unableToWrite);
}

/**
 * The only write of a seller's stock count. Runs inside the caller's transaction, after the caller locked the product row
 * and validated the counts; it opens no transaction and publishes nothing besides the movements it records.
 * Each count is a stock engine «set to N» in `warehouseId`: a `count_edit` of `new − current` for each count that changed (equal counts write nothing).
 * A variant with no row there counts from 0. `warehouseId` is only needed when there is a count.
 */
export function setVariantStock(input: Readonly<{ warehouseId: WarehouseId | null; counts: readonly StockCount[] }>, access: ProductAccess, deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  return applyProductMoves(input.warehouseId, input.counts.map((count): StockCountSet => ({ variantId: count.variantId, setTo: count.stock as NonNegativeInteger, cause: { kind: "count_edit", userId: access.userId } })), deps);
}

/**
 * Creates the stock rows of new variants in one warehouse through the stock engine, inside the caller's transaction: «Stock inicial» for each row
 * above zero, nothing recorded for a row created with 0. Without a warehouse (no initial stock asked) no row is created: a missing row reads as 0.
 * `actor` is null for seeds.
 */
export function createVariantStock(warehouseId: WarehouseId | null, rows: readonly Readonly<{ variantId: VariantId; quantity: number }>[], actor: UserId | null, deps: SetVariantStockDependencies): Promise<Result<void, ProductReadError>> {
  const created = warehouseId ? rows : rows.filter((row) => row.quantity > 0);
  return applyProductMoves(warehouseId, created.map((row): NewStockRow => ({ variantId: row.variantId, initial: row.quantity as NonNegativeInteger, cause: { kind: "initial_stock", userId: actor } })), deps);
}
