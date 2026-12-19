import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { NonZeroInteger, StockAdjustmentId, StockMove } from "@core/src/features/products/domain/stock-movement";

export type { StockAdjustmentId };
export type AdjustmentNote = string & { readonly __brand: "AdjustmentNote" };
export const adjustmentNoteMaxLength = 500;

export type AdjustmentLine = Readonly<{ variantId: VariantId; quantity: NonZeroInteger }>;
export type StockAdjustment = Readonly<{ id: StockAdjustmentId; note: AdjustmentNote | null; userId: UserId; createdAt: Date }>;
/** A variant's main-warehouse stock under the lock and the total of its product, which every adjusted line of that product must keep in the safe integer range. */
export type AdjustedStock = Readonly<{ productId: string; stock: NonNegativeInteger; productTotal: NonNegativeInteger }>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseStockAdjustmentId(value: unknown): Result<StockAdjustmentId, { reason: "INVALID_ID"; message: string }> {
  if (typeof value !== "string" || !uuid.test(value)) return err({ reason: "INVALID_ID", message: "An adjustment id is a UUID" });
  return ok(value as StockAdjustmentId);
}

/** Trimmed, 1–500 characters; blank means no note. */
export function parseAdjustmentNote(value: string | null): Result<AdjustmentNote | null, { reason: "NOTE_TOO_LONG"; message: string }> {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") return ok(null);
  if ([...trimmed].length > adjustmentNoteMaxLength) return err({ reason: "NOTE_TOO_LONG", message: `A note has at most ${adjustmentNoteMaxLength} characters` });
  return ok(trimmed as AdjustmentNote);
}

export type AdjustmentPlanError =
  | Readonly<{ code: "VARIANT_NOT_FOUND"; variantIds: readonly VariantId[]; message: string }>
  | Readonly<{ code: "INSUFFICIENT_STOCK"; shortLines: readonly Readonly<{ variantId: VariantId; available: number }>[]; message: string }>
  | Readonly<{ code: "INVALID_TOTAL_STOCK"; variantIds: readonly VariantId[]; message: string }>;

/** One move per line, in the request's order, with the adjustment as cause; nothing is planned unless every line can be applied. */
export function planAdjustmentMovements(lines: readonly AdjustmentLine[], stock: ReadonlyMap<VariantId, AdjustedStock>, adjustment: StockAdjustment): Result<readonly StockMove[], AdjustmentPlanError> {
  const missing = lines.filter((line) => !stock.has(line.variantId)).map((line) => line.variantId);
  if (missing.length > 0) return err({ code: "VARIANT_NOT_FOUND", variantIds: missing, message: "Some variants do not exist" });
  const shortLines = lines.flatMap((line) => {
    const current = stock.get(line.variantId)!.stock;
    return current + line.quantity < 0 ? [{ variantId: line.variantId, available: current }] : [];
  });
  if (shortLines.length > 0) return err({ code: "INSUFFICIENT_STOCK", shortLines, message: "Some variants have less stock than the adjustment takes" });
  const added = new Map<string, number>();
  for (const line of lines) added.set(stock.get(line.variantId)!.productId, (added.get(stock.get(line.variantId)!.productId) ?? 0) + line.quantity);
  const overflowing = new Set([...added].filter(([productId, sum]) => {
    const total = [...stock.values()].find((entry) => entry.productId === productId)!.productTotal;
    return total + sum > Number.MAX_SAFE_INTEGER;
  }).map(([productId]) => productId));
  if (overflowing.size > 0) return err({ code: "INVALID_TOTAL_STOCK",
    variantIds: lines.filter((line) => overflowing.has(stock.get(line.variantId)!.productId)).map((line) => line.variantId), message: "The product total would leave the safe range" });
  return ok(lines.map((line): StockMove => ({ variantId: line.variantId, quantity: line.quantity, cause: { kind: "adjustment", adjustmentId: adjustment.id, userId: adjustment.userId } })));
}
