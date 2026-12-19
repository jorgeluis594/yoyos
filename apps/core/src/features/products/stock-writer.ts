import type { UserId } from "@shared/identity";
import type { StockMove } from "@core/src/features/products/domain/stock-movement";
import { applyStockMovements as applyMoves } from "@core/src/features/products/application/apply-stock-movements";
import { deductOrderStock, restoreOrderStock, type OrderStockLine } from "@core/src/features/products/application/order-stock-moves";
import { countEditStockWriter, movementStockWriter } from "@core/src/features/products/infrastructure/stock-movements";

/** The stock writer wired to its database capabilities; every call runs inside the caller's transaction. */
export const applyStockMovements = (moves: readonly StockMove[]) => applyMoves(moves, movementStockWriter);
export const deductStockBulk = (lines: readonly OrderStockLine[], editor?: UserId) => deductOrderStock(lines, editor, movementStockWriter);
export const restoreStockBulk = (lines: readonly OrderStockLine[], cause: Readonly<{ kind: "cancellation" | "order_edit"; userId: UserId }>) => restoreOrderStock(lines, cause, movementStockWriter);
/** What `setVariantStock` needs to lock and write the seller's counts. */
export const setVariantStockDependencies = countEditStockWriter;
export type { OrderStockLine };
