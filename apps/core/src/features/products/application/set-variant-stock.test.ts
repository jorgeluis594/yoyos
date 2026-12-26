import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { StockChange, StockMovement, StockMovementId } from "@core/src/features/products/domain/stock-movement";
import { setVariantStock, type SetVariantStockDependencies } from "@core/src/features/products/application/set-variant-stock";
import { lAzul, mAzul, mNegro } from "@core/src/features/products/application/variant-action-fixtures";

const access = { companyId: "00000000-0000-4000-8000-0000000000aa" as never, userId: "00000000-0000-4000-8000-0000000000b1" as never };
const warehouseId = "00000000-0000-4000-8000-0000000000cc" as WarehouseId;

function fixture(stock: [VariantId, number][], overrides: Partial<SetVariantStockDependencies> = {}) {
  const locked: (readonly VariantId[])[] = [];
  const written: StockChange[] = [];
  const deps: SetVariantStockDependencies = {
    lockStock: async (_warehouse, variantIds) => { locked.push(variantIds); return ok({ warehouseId, quantities: new Map(stock.map(([id, n]) => [id, n as NonNegativeInteger])) }); },
    writeStock: async (_warehouse, change) => { written.push(change);
      return ok(change.movements.map(({ move, resultingStock }, index): StockMovement => ({ ...move, resultingStock, id: `m${index}` as StockMovementId, createdAt: new Date(0) }))); },
    ...overrides,
  };
  return { deps, locked, written };
}

test("locks the rows in variant order and records the difference of each changed count for the seller", async () => {
  const f = fixture([[lAzul, 1], [mNegro, 5], [mAzul, 0]]);
  const result = await setVariantStock({ warehouseId, counts: [{ variantId: lAzul, stock: 1 }, { variantId: mNegro, stock: 2 }, { variantId: mAzul, stock: 3 }] }, access, f.deps);
  expect(result.success).toBe(true);
  expect(f.locked).toEqual([[mNegro, mAzul, lAzul].sort()]);
  expect(f.written).toHaveLength(1);
  expect(f.written[0]!.counts.map((count) => [count.variantId, count.quantity])).toEqual([[mNegro, 2], [mAzul, 3]].sort());
  expect(f.written[0]!.movements.map(({ move }) => [move.variantId, move.quantity, move.cause])).toEqual([
    [mNegro, -3, { kind: "count_edit", userId: access.userId }], [mAzul, 3, { kind: "count_edit", userId: access.userId }]]);
});

test("writes nothing when no count is given or every count is unchanged", async () => {
  const empty = fixture([]);
  expect((await setVariantStock({ warehouseId, counts: [] }, access, empty.deps)).success).toBe(true);
  expect(empty.locked).toEqual([]);
  const same = fixture([[mNegro, 4]]);
  expect((await setVariantStock({ warehouseId, counts: [{ variantId: mNegro, stock: 4 }] }, access, same.deps)).success).toBe(true);
  expect(same.written).toEqual([]);
});

test("answers the lock and write errors unchanged", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
  expect(await setVariantStock({ warehouseId, counts: [{ variantId: mNegro, stock: 1 }] }, access, fixture([], { lockStock: async () => failure }).deps)).toBe(failure);
  expect(await setVariantStock({ warehouseId, counts: [{ variantId: mNegro, stock: 1 }] }, access, fixture([[mNegro, 0]], { writeStock: async () => failure }).deps)).toBe(failure);
});

test("a row missing for one of the counts is a persistence failure and writes nothing", async () => {
  const f = fixture([[mNegro, 0]]);
  const result = await setVariantStock({ warehouseId, counts: [{ variantId: mNegro, stock: 1 }, { variantId: mAzul, stock: 1 }] }, access, f.deps);
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(f.written).toEqual([]);
});
