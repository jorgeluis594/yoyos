import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { NonZeroInteger, StockAdjustmentId, StockMove, StockMovesOutcome } from "@core/src/features/products/domain/stock-movement";

export type { StockAdjustmentId };
export type AdjustmentNote = string & { readonly __brand: "AdjustmentNote" };
export const adjustmentNoteMaxLength = 500;

export type AdjustmentLine = Readonly<{ variantId: VariantId; quantity: NonZeroInteger }>;
export type StockAdjustment = Readonly<{ id: StockAdjustmentId; note: AdjustmentNote | null; userId: UserId; createdAt: Date }>;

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

/** One move per line, in the request's order, with the adjustment as cause. */
export function adjustmentMoves(lines: readonly AdjustmentLine[], adjustment: StockAdjustment): readonly StockMove[] {
  return lines.map((line): StockMove => ({ variantId: line.variantId, quantity: line.quantity, cause: { kind: "adjustment", adjustmentId: adjustment.id, userId: adjustment.userId } }));
}

/**
 * Why the stock engine refused the adjustment's moves, in the seller's terms: a line without a stock row is not found (before anything else),
 * a line that would leave its variant below zero is short with its current stock, and a product total out of the safe range is invalid.
 */
export function adjustmentRefusal(lines: readonly AdjustmentLine[], refused: Exclude<StockMovesOutcome, { kind: "applied" }>): AdjustmentPlanError {
  if (refused.kind === "over_product_total") return { code: "INVALID_TOTAL_STOCK", variantIds: refused.variantIds, message: "The product total would leave the safe range" };
  const missing = lines.filter((line) => !refused.stock.has(line.variantId) && refused.variantIds.includes(line.variantId)).map((line) => line.variantId);
  if (missing.length > 0) return { code: "VARIANT_NOT_FOUND", variantIds: missing, message: "Some variants do not exist" };
  const shortLines = lines.filter((line) => refused.variantIds.includes(line.variantId)).map((line) => ({ variantId: line.variantId, available: refused.stock.get(line.variantId)! }));
  return { code: "INSUFFICIENT_STOCK", shortLines, message: "Some variants have less stock than the adjustment takes" };
}
