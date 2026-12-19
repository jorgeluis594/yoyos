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
