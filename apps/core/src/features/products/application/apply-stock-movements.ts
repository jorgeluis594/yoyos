import { ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { planStockMoves, type LockedQuantities, type StockChange, type StockMove, type StockMovement, type StockMovesOutcome } from "@core/src/features/products/domain/stock-movement";

/** The main-warehouse stock rows of some variants, locked `FOR UPDATE` in variantId order for the rest of the transaction. */
export type LockedStock = Readonly<{ warehouseId: WarehouseId; quantities: LockedQuantities }>;

/** The stock writer's two capabilities: lock and read the rows, then store what the application decided. */
export type StockWriterDependencies<E extends AppError> = Readonly<{
  /** Distinct variantIds in order; runs inside the caller's transaction. */
  lockStock: (variantIds: readonly VariantId[]) => Promise<Result<LockedStock, E>>;
  /** Writes the new counts and inserts the movements; answers the movements in the order given, with their ids and moments. */
  writeStock: (warehouseId: WarehouseId, change: StockChange) => Promise<Result<readonly StockMovement[], E>>;
}>;

export const distinctVariantIds = (items: readonly Readonly<{ variantId: VariantId }>[]): VariantId[] => [...new Set(items.map((item) => item.variantId))].sort();

/**
 * Applies every move or none inside the caller's transaction: locks the stock rows, plans the moves under the lock (`short` when a row is missing
 * or would go below zero; nothing is written then), and writes the counts with one movement per move.
 */
export async function applyStockMovements<E extends AppError>(moves: readonly StockMove[], deps: StockWriterDependencies<E>): Promise<Result<StockMovesOutcome, E>> {
  if (moves.length === 0) return ok({ kind: "applied", movements: [] });
  const locked = await deps.lockStock(distinctVariantIds(moves));
  if (!locked.success) return locked;
  const plan = planStockMoves(moves, locked.data.quantities);
  if (plan.kind === "short") return ok(plan);
  const written = await deps.writeStock(locked.data.warehouseId, plan.change);
  if (!written.success) return written;
  return ok({ kind: "applied", movements: written.data });
}
