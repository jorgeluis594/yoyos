import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { ServeOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { AdjustedStock, StockAdjustmentId } from "@core/src/features/products/domain/stock-adjustment";
import type { NonZeroInteger, StockMove, StockMovement, StockMovementId } from "@core/src/features/products/domain/stock-movement";
import { recordStockAdjustment, type RecordStockAdjustmentDependencies, type RecordStockAdjustmentInput } from "@core/src/features/products/application/record-stock-adjustment";

const access = { companyId: "00000000-0000-4000-8000-000000000001" as CompanyId, userId: "u1" as UserId };
const m = "00000000-0000-4000-8000-00000000000a" as VariantId;
const l = "00000000-0000-4000-8000-00000000000b" as VariantId;
const q = (n: number) => n as NonZeroInteger;
const input = (...quantities: [VariantId, number][]): RecordStockAdjustmentInput => ({ id: "00000000-0000-4000-8000-0000000000ff" as StockAdjustmentId,
  lines: quantities.map(([variantId, quantity]) => ({ variantId, quantity: q(quantity) })) as unknown as RecordStockAdjustmentInput["lines"], note: null });
const served: ServeOutcome = { candidates: 1, deducted: 1, skippedLocked: 0, skippedInvalid: 0, budgetExhausted: false, failed: null };

function fixture(overrides: Partial<RecordStockAdjustmentDependencies> = {}, stock: [VariantId, number][] = [[m, 8], [l, 3]]) {
  const calls: string[] = [];
  const applied: StockMove[][] = [];
  const published: unknown[] = [];
  const deps: RecordStockAdjustmentDependencies = {
    transaction: async (_company, work) => work(),
    insertAdjustment: async () => { calls.push("insert"); return ok(true); },
    lockAdjustedStock: async () => { calls.push("lock"); return ok(new Map(stock.map(([id, n]) => [id, { productId: "p", stock: n as NonNegativeInteger, productTotal: 11 as NonNegativeInteger } satisfies AdjustedStock]))); },
    applyStockMovements: async (moves) => { calls.push("apply"); applied.push([...moves]);
      return ok({ kind: "applied" as const, movements: moves.map((move, index): StockMovement => ({ ...move, id: `id${index}` as StockMovementId, resultingStock: 0 as NonNegativeInteger, createdAt: new Date(0) })) }); },
    publishStockIncreased: async (event) => { calls.push("publish"); published.push(event); return ok(served); },
    clock: () => new Date(0),
    ...overrides,
  };
  return { deps, calls, applied, published };
}

test("records an adjustment, applies its moves and publishes the increased variants", async () => {
  const f = fixture();
  const result = await recordStockAdjustment(input([m, 12], [l, -2]), access, f.deps);
  expect(result).toMatchObject({ success: true, data: { serving: served, adjustment: { userId: "u1" } } });
  expect(f.calls).toEqual(["insert", "lock", "apply", "publish"]);
  expect(f.applied[0]!.map((move) => move.quantity)).toEqual([12, -2]);
  expect(f.published).toEqual([{ companyId: access.companyId, variantIds: [m] }]);
});

test("publishes nothing when every line subtracts", async () => {
  const f = fixture();
  const result = await recordStockAdjustment(input([m, -1], [l, -2]), access, f.deps);
  expect(result).toMatchObject({ success: true, data: { serving: null } });
  expect(f.published).toEqual([]);
});

test("answers already recorded when the adjustment id exists and writes nothing", async () => {
  const f = fixture({ insertAdjustment: async () => ok(false) });
  expect(await recordStockAdjustment(input([m, 1]), access, f.deps)).toMatchObject({ success: false, error: { code: "ADJUSTMENT_ALREADY_RECORDED" } });
  expect(f.calls).toEqual([]);
});

test("writes nothing when a line is short", async () => {
  const f = fixture();
  expect(await recordStockAdjustment(input([m, -9], [l, 2]), access, f.deps))
    .toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK", shortLines: [{ variantId: m, available: 8 }] } });
  expect(f.applied).toEqual([]);
  expect(f.published).toEqual([]);
});

test("keeps the adjustment when serving waiting orders fails contained", async () => {
  const failed: ServeOutcome = { ...served, deducted: 0, failed: { stage: "deduct", errorCode: "LOCK_TIMEOUT" } as unknown as ServeOutcome["failed"] };
  const f = fixture({ publishStockIncreased: async () => ok(failed) });
  expect(await recordStockAdjustment(input([m, 5]), access, f.deps)).toMatchObject({ success: true, data: { serving: failed } });
});

test("a transaction-ending failure while serving returns the failure and nothing is kept", async () => {
  const f = fixture({ publishStockIncreased: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "ended" }) });
  expect(await recordStockAdjustment(input([m, 5]), access, f.deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", stage: "serve_waiting" } });
});
