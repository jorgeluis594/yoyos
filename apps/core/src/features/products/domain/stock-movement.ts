import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";

export type StockMovementId = string & { readonly __brand: "StockMovementId" };
/** The id the seller's client generates for one adjustment; see `domain/stock-adjustment.ts`. */
export type StockAdjustmentId = string & { readonly __brand: "StockAdjustmentId" };
export type NonZeroInteger = number & { readonly __brand: "NonZeroInteger" };

export type StockMovementKind = "sale" | "cancellation" | "order_edit" | "adjustment" | "count_edit" | "initial_stock";
export const stockMovementKinds: readonly StockMovementKind[] = ["sale", "cancellation", "order_edit", "adjustment", "count_edit", "initial_stock"];

/** Why stock moved; each variant carries exactly the references its kind needs (the table checks say the same). */
export type StockMovementCause =
  | Readonly<{ kind: "sale"; orderId: OrderId }>
  | Readonly<{ kind: "cancellation" | "order_edit"; orderId: OrderId; userId: UserId }>
  | Readonly<{ kind: "adjustment"; adjustmentId: StockAdjustmentId; userId: UserId }>
  | Readonly<{ kind: "count_edit"; userId: UserId }>
  | Readonly<{ kind: "initial_stock"; userId: UserId | null }>;

/** One signed change of one variant's main-warehouse stock. */
export type StockMove = Readonly<{ variantId: VariantId; quantity: NonZeroInteger; cause: StockMovementCause }>;
export type StockMovement = StockMove & Readonly<{ id: StockMovementId; resultingStock: NonNegativeInteger; createdAt: Date }>;
export type StockMovesOutcome =
  | Readonly<{ kind: "applied"; movements: readonly StockMovement[] }>
  | Readonly<{ kind: "short"; variantIds: readonly VariantId[] }>;

/** A signed whole number other than 0, within the safe integer range. */
export function parseNonZeroInteger(value: unknown): Result<NonZeroInteger, { reason: "INVALID_QUANTITY"; message: string }> {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) return err({ reason: "INVALID_QUANTITY", message: "A movement is a whole number other than 0" });
  return ok(value as NonZeroInteger);
}

/** The references a cause stores, as the columns of the movement row. */
export function causeColumns(cause: StockMovementCause): Readonly<{ kind: StockMovementKind; orderId: string | null; adjustmentId: string | null; userId: string | null }> {
  switch (cause.kind) {
    case "sale": return { kind: cause.kind, orderId: cause.orderId, adjustmentId: null, userId: null };
    case "cancellation":
    case "order_edit": return { kind: cause.kind, orderId: cause.orderId, adjustmentId: null, userId: cause.userId };
    case "adjustment": return { kind: cause.kind, orderId: null, adjustmentId: cause.adjustmentId, userId: cause.userId };
    case "count_edit": return { kind: cause.kind, orderId: null, adjustmentId: null, userId: cause.userId };
    case "initial_stock": return { kind: cause.kind, orderId: null, adjustmentId: null, userId: cause.userId };
  }
}

/** The stock of each variant as read under its row lock; a variant without a stock row is an absent key. */
export type LockedQuantities = ReadonlyMap<VariantId, NonNegativeInteger>;
/** A new count of one variant's stock row. */
export type StockRowCount = Readonly<{ variantId: VariantId; quantity: NonNegativeInteger }>;
/** A movement to record, with the stock its variant holds right after it. */
export type PlannedMovement = Readonly<{ move: StockMove; resultingStock: NonNegativeInteger }>;
/** What a stock write stores: the new counts (variantId order) and their movements (request order). */
export type StockChange = Readonly<{ counts: readonly StockRowCount[]; movements: readonly PlannedMovement[] }>;
export type PlannedStockMoves = Readonly<{ kind: "planned"; change: StockChange }> | Readonly<{ kind: "short"; variantIds: readonly VariantId[] }>;

const byVariantId = (a: Readonly<{ variantId: VariantId }>, b: Readonly<{ variantId: VariantId }>) => a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0;

/**
 * Plans every move or none against the locked stock. A variant is short when it has no stock row or its stock would go below zero
 * at any move; then nothing is planned. The moves of one variant apply in request order, and each movement carries the stock it leaves.
 */
export function planStockMoves(moves: readonly StockMove[], current: LockedQuantities): PlannedStockMoves {
  const running = new Map<VariantId, number>();
  const short = new Set<VariantId>();
  const movements: PlannedMovement[] = [];
  for (const move of moves) {
    const before = running.get(move.variantId) ?? current.get(move.variantId);
    if (before === undefined) { short.add(move.variantId); continue; }
    const after = before + move.quantity;
    running.set(move.variantId, after);
    if (after < 0) short.add(move.variantId);
    movements.push({ move, resultingStock: after as NonNegativeInteger });
  }
  if (short.size > 0) return { kind: "short", variantIds: [...short].sort() };
  const counts = [...running].map(([variantId, quantity]): StockRowCount => ({ variantId, quantity: quantity as NonNegativeInteger })).sort(byVariantId);
  return { kind: "planned", change: { counts, movements } };
}

/**
 * Replaces counts: each count that differs from the locked stock becomes a `count_edit` movement of `new − current`; equal counts record and write nothing.
 * `found` is how many counts have a stock row; the counts without one are left out.
 */
export function planCountEdits(counts: readonly Readonly<{ variantId: VariantId; stock: number }>[], current: LockedQuantities, actor: UserId): Readonly<{ found: number; change: StockChange }> {
  const found = counts.filter((count) => current.has(count.variantId));
  const changed = found.filter((count) => count.stock !== current.get(count.variantId));
  return {
    found: found.length,
    change: {
      counts: changed.map((count): StockRowCount => ({ variantId: count.variantId, quantity: count.stock as NonNegativeInteger })).sort(byVariantId),
      movements: changed.map((count): PlannedMovement => ({
        move: { variantId: count.variantId, quantity: (count.stock - current.get(count.variantId)!) as NonZeroInteger, cause: { kind: "count_edit", userId: actor } },
        resultingStock: count.stock as NonNegativeInteger,
      })),
    },
  };
}

/** The `initial_stock` movements of new stock rows: one per row above zero, none for a row created with 0. */
export function initialStockMovements(rows: readonly Readonly<{ variantId: VariantId; quantity: number }>[], actor: UserId | null): readonly PlannedMovement[] {
  return rows.filter((row) => row.quantity > 0).map((row) => ({
    move: { variantId: row.variantId, quantity: row.quantity as NonZeroInteger, cause: { kind: "initial_stock", userId: actor } },
    resultingStock: row.quantity as NonNegativeInteger,
  }));
}
