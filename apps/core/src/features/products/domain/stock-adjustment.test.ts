import { expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import { parseAdjustmentNote, planAdjustmentMovements, type AdjustedStock, type AdjustmentLine, type StockAdjustment, type StockAdjustmentId } from "@core/src/features/products/domain/stock-adjustment";
import type { NonZeroInteger } from "@core/src/features/products/domain/stock-movement";

const m = "00000000-0000-4000-8000-00000000000a" as VariantId;
const l = "00000000-0000-4000-8000-00000000000b" as VariantId;
const other = "00000000-0000-4000-8000-00000000000c" as VariantId;
const adjustment: StockAdjustment = { id: "00000000-0000-4000-8000-0000000000ff" as StockAdjustmentId, note: null, userId: "u1" as UserId, createdAt: new Date(0) };
const line = (variantId: VariantId, quantity: number): AdjustmentLine => ({ variantId, quantity: quantity as NonZeroInteger });
const stock = (entries: [VariantId, string, number, number][]) => new Map(entries.map(([id, productId, current, total]) =>
  [id, { productId, stock: current as NonNegativeInteger, productTotal: total as NonNegativeInteger } satisfies AdjustedStock]));

test("plans one move per line in request order with the adjustment as cause", () => {
  const plan = planAdjustmentMovements([line(l, 6), line(m, 12)], stock([[m, "p", 8, 11], [l, "p", 3, 11]]), adjustment);
  expect(plan).toEqual({ success: true, data: [
    { variantId: l, quantity: 6, cause: { kind: "adjustment", adjustmentId: adjustment.id, userId: "u1" } },
    { variantId: m, quantity: 12, cause: { kind: "adjustment", adjustmentId: adjustment.id, userId: "u1" } },
  ] });
});

test("rejects every line whose subtraction would leave the variant below zero, with its current stock", () => {
  const plan = planAdjustmentMovements([line(m, -5), line(l, -10), line(other, 2)], stock([[m, "p", 3, 6], [l, "p", 3, 6], [other, "q", 1, 1]]), adjustment);
  expect(plan).toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK", shortLines: [{ variantId: m, available: 3 }, { variantId: l, available: 3 }] } });
});

test("rejects a line whose variant was not locked as not found", () => {
  const plan = planAdjustmentMovements([line(m, 1), line(other, 1)], stock([[m, "p", 3, 3]]), adjustment);
  expect(plan).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantIds: [other] } });
});

test("rejects an addition that takes the product total above the safe integer range", () => {
  const total = Number.MAX_SAFE_INTEGER - 1;
  const plan = planAdjustmentMovements([line(m, 1), line(l, 1)], stock([[m, "p", 0, total], [l, "p", 0, total], [other, "q", 0, 0]]), adjustment);
  expect(plan).toMatchObject({ success: false, error: { code: "INVALID_TOTAL_STOCK", variantIds: [m, l] } });
  expect(planAdjustmentMovements([line(m, 1)], stock([[m, "p", 0, total]]), adjustment).success).toBe(true);
});

test("parses a note of 500 characters and refuses 501", () => {
  expect(parseAdjustmentNote("a".repeat(500)).success).toBe(true);
  expect(parseAdjustmentNote("a".repeat(501))).toMatchObject({ success: false, error: { reason: "NOTE_TOO_LONG" } });
  expect(parseAdjustmentNote("  ")).toEqual({ success: true, data: null });
});
