import { ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { NonZeroInteger, StockMove } from "@core/src/features/products/domain/stock-movement";
import { applyStockMovements, type StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";

/** A unit count of one variant that an order takes out of or gives back to the stock. */
export type OrderStockLine = Readonly<{ variantId: VariantId; quantity: number; orderId: OrderId }>;

/**
 * Decrements every line or none and records one movement per line: `sale`, or `order_edit` when `editor` (the editing user) is given.
 * Returns the number of lines applied, or 0 when any row is short or missing.
 */
export async function deductOrderStock<E extends AppError>(warehouseId: WarehouseId, lines: readonly OrderStockLine[], editor: UserId | undefined, deps: StockWriterDependencies<E>): Promise<Result<number, E>> {
  const moves = lines.map((line): StockMove => ({ variantId: line.variantId, quantity: -line.quantity as NonZeroInteger,
    cause: editor ? { kind: "order_edit", orderId: line.orderId, userId: editor } : { kind: "sale", orderId: line.orderId } }));
  return appliedLines(await applyStockMovements(warehouseId, moves, deps), lines.length);
}

/** Adds units back and records one `cancellation` or `order_edit` movement per line for the acting user; returns the number of lines applied, or 0 when a row is missing. */
export async function restoreOrderStock<E extends AppError>(warehouseId: WarehouseId, lines: readonly OrderStockLine[], cause: Readonly<{ kind: "cancellation" | "order_edit"; userId: UserId }>, deps: StockWriterDependencies<E>): Promise<Result<number, E>> {
  const moves = lines.map((line): StockMove => ({ variantId: line.variantId, quantity: line.quantity as NonZeroInteger, cause: { kind: cause.kind, orderId: line.orderId, userId: cause.userId } }));
  return appliedLines(await applyStockMovements(warehouseId, moves, deps), lines.length);
}

function appliedLines<E extends AppError>(outcome: Awaited<ReturnType<typeof applyStockMovements<E>>>, lineCount: number): Result<number, E> {
  if (!outcome.success) return outcome;
  return ok(outcome.data.kind === "applied" ? lineCount : 0);
}
