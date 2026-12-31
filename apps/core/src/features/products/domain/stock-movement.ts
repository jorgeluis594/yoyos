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
  | Readonly<{ kind: "cancellation"; orderId: OrderId; userId: UserId }>
  /** No user when a buyer's message that nobody uploaded edited the order. */
  | Readonly<{ kind: "order_edit"; orderId: OrderId; userId: UserId | null }>
  | Readonly<{ kind: "adjustment"; adjustmentId: StockAdjustmentId; userId: UserId }>
  | Readonly<{ kind: "count_edit"; userId: UserId }>
  | Readonly<{ kind: "initial_stock"; userId: UserId | null }>;

/** One signed change of one variant's stock in the warehouse the caller names. */
export type StockMove = Readonly<{ variantId: VariantId; quantity: NonZeroInteger; cause: StockMovementCause }>;
/** The seller's count replace: «set the stock to N». The engine records the difference from the locked stock; an equal count records nothing. */
export type StockCountSet = Readonly<{ variantId: VariantId; setTo: NonNegativeInteger; cause: Extract<StockMovementCause, { kind: "count_edit" }> }>;
/** The stock row of a new variant with its first count; above zero it records «Stock inicial», 0 creates the row and records nothing. */
export type NewStockRow = Readonly<{ variantId: VariantId; initial: NonNegativeInteger; cause: Extract<StockMovementCause, { kind: "initial_stock" }> }>;
/** What a caller asks the stock engine for; every change of a variant's stock is one of these. */
export type StockEngineMove = StockMove | StockCountSet | NewStockRow;
export type StockMovement = StockMove & Readonly<{ id: StockMovementId; resultingStock: NonNegativeInteger; createdAt: Date }>;
export type StockMovesOutcome =
  | Readonly<{ kind: "applied"; movements: readonly StockMovement[] }>
  /** A variant without a stock row (or, for a new row, with one already), or one that would go below zero; `stock` is the locked stock of those variants (absent: no row). */
  | Readonly<{ kind: "short"; variantIds: readonly VariantId[]; stock: LockedQuantities }>
  /** The total stock of a product would leave the safe integer range (only checked when the caller asks for product totals). */
  | Readonly<{ kind: "over_product_total"; variantIds: readonly VariantId[] }>;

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
/** The product of each locked variant and that product's total over every warehouse, read under the same lock. */
export type ProductTotals = ReadonlyMap<VariantId, Readonly<{ productId: string; total: NonNegativeInteger }>>;
/** A new count of one variant's stock row. */
export type StockRowCount = Readonly<{ variantId: VariantId; quantity: NonNegativeInteger }>;
/** A movement to record, with the stock its variant holds right after it. */
export type PlannedMovement = Readonly<{ move: StockMove; resultingStock: NonNegativeInteger }>;
/** What a stock write stores: the rows to create and the new counts of existing rows (variantId order), and their movements (request order). */
export type StockChange = Readonly<{ newRows: readonly StockRowCount[]; counts: readonly StockRowCount[]; movements: readonly PlannedMovement[] }>;
export type PlannedStockMoves = Readonly<{ kind: "planned"; change: StockChange }> | Exclude<StockMovesOutcome, { kind: "applied" }>;

const byVariantId = (a: Readonly<{ variantId: VariantId }>, b: Readonly<{ variantId: VariantId }>) => a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0;
const counted = (entries: Iterable<[VariantId, number]>) => [...entries].map(([variantId, quantity]): StockRowCount => ({ variantId, quantity: quantity as NonNegativeInteger })).sort(byVariantId);

/** The signed quantity a move applies to `before`: its own, the difference to the count it sets, or the first count of a new row. */
function signedQuantity(move: StockEngineMove, before: number): number {
  if ("setTo" in move) return move.setTo - before;
  if ("initial" in move) return move.initial;
  return move.quantity;
}

/** The variants (request order) whose product total would pass the safe integer range after the planned counts. */
function overflowingVariants(moves: readonly StockEngineMove[], current: LockedQuantities, running: ReadonlyMap<VariantId, number>, totals: ProductTotals): VariantId[] {
  const added = new Map<string, number>();
  for (const [variantId, after] of running) {
    const product = totals.get(variantId);
    if (product) added.set(product.productId, (added.get(product.productId) ?? 0) + after - (current.get(variantId) ?? 0));
  }
  const overflowing = new Set([...added].filter(([productId, sum]) => [...totals.values()].find((entry) => entry.productId === productId)!.total + sum > Number.MAX_SAFE_INTEGER).map(([productId]) => productId));
  return [...new Set(moves.map((move) => move.variantId))].filter((variantId) => overflowing.has(totals.get(variantId)?.productId ?? ""));
}

/**
 * Plans every move or none against the locked stock. A variant is short when it has no stock row (or, for a new row, already has one) or its stock
 * would go below zero at any move; then nothing is planned. The moves of one variant apply in request order, each movement carries the stock it leaves,
 * and a move that changes nothing (a count equal to the stock, a new row at 0) records nothing. With `totals`, a product whose total would pass the safe
 * integer range refuses the whole plan.
 */
export function planStockMoves(moves: readonly StockEngineMove[], current: LockedQuantities, totals?: ProductTotals): PlannedStockMoves {
  const running = new Map<VariantId, number>();
  const created = new Map<VariantId, number>();
  const short = new Set<VariantId>();
  const movements: PlannedMovement[] = [];
  for (const move of moves) {
    const before = running.get(move.variantId) ?? created.get(move.variantId) ?? current.get(move.variantId);
    const isNew = "initial" in move;
    if (isNew ? before !== undefined : before === undefined) { short.add(move.variantId); continue; }
    const quantity = signedQuantity(move, before ?? 0);
    const after = (before ?? 0) + quantity;
    if (quantity !== 0 || isNew) (isNew || created.has(move.variantId) ? created : running).set(move.variantId, after);
    if (after < 0) short.add(move.variantId);
    if (quantity !== 0) movements.push({ move: { variantId: move.variantId, quantity: quantity as NonZeroInteger, cause: move.cause }, resultingStock: after as NonNegativeInteger });
  }
  if (short.size > 0) {
    const variantIds = [...short].sort();
    return { kind: "short", variantIds, stock: new Map(variantIds.flatMap((id) => current.has(id) ? [[id, current.get(id)!] as const] : [])) };
  }
  const overflowing = totals ? overflowingVariants(moves, current, running, totals) : [];
  if (overflowing.length > 0) return { kind: "over_product_total", variantIds: overflowing };
  return { kind: "planned", change: { newRows: counted(created), counts: counted(running), movements } };
}
