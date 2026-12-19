import { expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import { adjustmentMoves, adjustmentRefusal, parseAdjustmentNote, type AdjustmentLine, type StockAdjustment, type StockAdjustmentId } from "@core/src/features/products/domain/stock-adjustment";
import type { NonZeroInteger } from "@core/src/features/products/domain/stock-movement";

const m = "00000000-0000-4000-8000-00000000000a" as VariantId;
const l = "00000000-0000-4000-8000-00000000000b" as VariantId;
const other = "00000000-0000-4000-8000-00000000000c" as VariantId;
const adjustment: StockAdjustment = { id: "00000000-0000-4000-8000-0000000000ff" as StockAdjustmentId, note: null, userId: "u1" as UserId, createdAt: new Date(0) };
const line = (variantId: VariantId, quantity: number): AdjustmentLine => ({ variantId, quantity: quantity as NonZeroInteger });
const stock = (entries: [VariantId, number][]) => new Map(entries.map(([id, n]) => [id, n as NonNegativeInteger]));

test("builds one move per line in request order with the adjustment as cause", () => {
  expect(adjustmentMoves([line(l, 6), line(m, 12)], adjustment)).toEqual([
    { variantId: l, quantity: 6, cause: { kind: "adjustment", adjustmentId: adjustment.id, userId: "u1" } },
    { variantId: m, quantity: 12, cause: { kind: "adjustment", adjustmentId: adjustment.id, userId: "u1" } },
  ]);
});

test("a short refusal lists every line that would go below zero, in request order, with its current stock", () => {
  const refusal = adjustmentRefusal([line(m, -5), line(l, -10), line(other, 2)], { kind: "short", variantIds: [m, l].sort(), stock: stock([[m, 3], [l, 3]]) });
  expect(refusal).toMatchObject({ code: "INSUFFICIENT_STOCK", shortLines: [{ variantId: m, available: 3 }, { variantId: l, available: 3 }] });
});

test("a line without a stock row is not found, before any short line", () => {
  expect(adjustmentRefusal([line(m, -9), line(other, 1)], { kind: "short", variantIds: [m, other], stock: stock([[m, 3]]) })).toMatchObject({ code: "VARIANT_NOT_FOUND", variantIds: [other] });
});

test("a product total out of the safe range is invalid total stock", () => {
  expect(adjustmentRefusal([line(m, 1), line(l, 1)], { kind: "over_product_total", variantIds: [m, l] })).toMatchObject({ code: "INVALID_TOTAL_STOCK", variantIds: [m, l] });
});

test("parses a note of 500 characters and refuses 501", () => {
  expect(parseAdjustmentNote("a".repeat(500)).success).toBe(true);
  expect(parseAdjustmentNote("a".repeat(501))).toMatchObject({ success: false, error: { reason: "NOTE_TOO_LONG" } });
  expect(parseAdjustmentNote("  ")).toEqual({ success: true, data: null });
});
