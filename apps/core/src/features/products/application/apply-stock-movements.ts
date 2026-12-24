import { ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { planStockMoves, type LockedQuantities, type ProductTotals, type StockChange, type StockEngineMove, type StockMovement, type StockMovesOutcome } from "@core/src/features/products/domain/stock-movement";

/** One warehouse's stock rows of some variants, locked `FOR UPDATE` in variantId order for the rest of the transaction; `productTotals` only when asked. */
export type LockedStock = Readonly<{ quantities: LockedQuantities; productTotals?: ProductTotals }>;
/**
 * `wait` first creates, with 0, the missing rows of the variants that exist (except those of `newVariantIds`, whose rows the change itself creates);
 * `skip_locked` (the recovery job) creates none and leaves out the rows another transaction holds. `productTotals` also reads each locked
 * variant's product total over every warehouse.
 */
export type StockLockOptions = Readonly<{ mode: "wait" | "skip_locked"; productTotals?: boolean; newVariantIds?: readonly VariantId[] }>;
export type ApplyStockOptions = Partial<Pick<StockLockOptions, "mode" | "productTotals">>;

/** The stock engine's two capabilities: lock and read the rows, then store what the engine decided. */
export type StockWriterDependencies<E extends AppError> = Readonly<{
  /** Distinct variantIds in order; runs inside the caller's transaction. */
  lockStock: (warehouseId: WarehouseId, variantIds: readonly VariantId[], options: StockLockOptions) => Promise<Result<LockedStock, E>>;
  /** Creates the new rows, writes the new counts and inserts the movements; answers the movements in the order given, with their ids and moments. */
  writeStock: (warehouseId: WarehouseId, change: StockChange) => Promise<Result<readonly StockMovement[], E>>;
}>;

export const distinctVariantIds = (items: readonly Readonly<{ variantId: VariantId }>[]): VariantId[] => [...new Set(items.map((item) => item.variantId))].sort();

const writesNothing = (change: StockChange) => change.newRows.length === 0 && change.counts.length === 0 && change.movements.length === 0;

/**
 * The stock engine: every change of a variant's stock goes through here, one warehouse at a time. Inside the caller's transaction it locks the stock rows once in variantId order,
 * lets the domain plan every move or none under the lock (`short` when a row is missing, already exists for a new row, or would go below zero;
 * `over_product_total` when asked to keep product totals in range), and writes the rows, counts and one movement per change. Nothing is written
 * unless the outcome is `applied`.
 */
export async function applyStockMovements<E extends AppError>(warehouseId: WarehouseId, moves: readonly StockEngineMove[], deps: StockWriterDependencies<E>,
  options: ApplyStockOptions = {}): Promise<Result<StockMovesOutcome, E>> {
  if (moves.length === 0) return ok({ kind: "applied", movements: [] });
  const newVariantIds = distinctVariantIds(moves.filter((move) => "initial" in move));
  const locked = await deps.lockStock(warehouseId, distinctVariantIds(moves), { mode: options.mode ?? "wait", productTotals: options.productTotals ?? false,
    ...newVariantIds.length ? { newVariantIds } : {} });
  if (!locked.success) return locked;
  const plan = planStockMoves(moves, locked.data.quantities, locked.data.productTotals);
  if (plan.kind !== "planned") return ok(plan);
  if (writesNothing(plan.change)) return ok({ kind: "applied", movements: [] });
  const written = await deps.writeStock(warehouseId, plan.change);
  if (!written.success) return written;
  return ok({ kind: "applied", movements: written.data });
}
