import type { UserId } from "@shared/identity";
import type { StockEngineMove } from "@core/src/features/products/domain/stock-movement";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { applyStockMovements as applyMoves, type ApplyStockOptions } from "@core/src/features/products/application/apply-stock-movements";
import { deductOrderStock, restoreOrderStock, type OrderStockLine } from "@core/src/features/products/application/order-stock-moves";
import { createVariantStock } from "@core/src/features/products/application/set-variant-stock";
import { deleteEmptyStockRows, lockStockQuantities, movementStockWriter, productStockWriter } from "@core/src/features/products/infrastructure/stock-movements";

/**
 * The stock engine wired to its database capabilities: every change of a variant's stock goes through `applyMoves`, and this is the only module that
 * imports the stock infrastructure. Every call runs inside the caller's transaction.
 */
export const applyStockMovements = (warehouseId: WarehouseId, moves: readonly StockEngineMove[], options?: ApplyStockOptions) => applyMoves(warehouseId, moves, movementStockWriter, options);
export const deductStockBulk = (warehouseId: WarehouseId, lines: readonly OrderStockLine[], editor?: UserId) => deductOrderStock(warehouseId, lines, editor, movementStockWriter);
export const restoreStockBulk = (warehouseId: WarehouseId, lines: readonly OrderStockLine[], cause: Readonly<{ kind: "cancellation" | "order_edit"; userId: UserId }>) =>
  restoreOrderStock(warehouseId, lines, cause, movementStockWriter);
/** The engine's lock for order flows that read the stock before deciding; `skip_locked` for the recovery job. Raw quantities. */
export const lockVariantStock = (warehouseId: WarehouseId, variantIds: readonly VariantId[], mode: "wait" | "skip_locked") => lockStockQuantities(warehouseId, variantIds, mode);
/** What `setVariantStock` needs: the engine's capabilities with the product writes' error policy. */
export const setVariantStockDependencies = productStockWriter;
/** Creates the stock rows of new variants in one warehouse through the engine, recording «Stock inicial» above zero. */
export const insertStockRows = (warehouseId: WarehouseId | null, rows: readonly Readonly<{ variantId: VariantId; quantity: number }>[], actor: UserId | null) =>
  createVariantStock(warehouseId, rows, actor, productStockWriter);
/** Removing the emptied rows when a variant is deleted is not a stock change (nothing moves), so it records nothing. */
export { deleteEmptyStockRows };
export type { OrderStockLine };
