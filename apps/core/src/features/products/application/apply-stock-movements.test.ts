import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { UserId } from "@shared/identity";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { NonZeroInteger, StockChange, StockMove, StockMovement, StockMovementId } from "@core/src/features/products/domain/stock-movement";
import { applyStockMovements, type StockLockOptions, type StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";

const a = "00000000-0000-4000-8000-00000000000a" as VariantId;
const b = "00000000-0000-4000-8000-00000000000b" as VariantId;
const warehouseId = "00000000-0000-4000-8000-0000000000cc" as WarehouseId;
const sale = (variantId: VariantId, quantity: number): StockMove => ({ variantId, quantity: -quantity as NonZeroInteger, cause: { kind: "sale", orderId: "o1" as OrderId } });
type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

function fixture(stock: [VariantId, number][], overrides: Partial<StockWriterDependencies<Failure>> = {}) {
  const locked: (readonly VariantId[])[] = [];
  const options: StockLockOptions[] = [];
  const written: StockChange[] = [];
  const deps: StockWriterDependencies<Failure> = {
    lockStock: async (_warehouse, variantIds, lockOptions) => { locked.push(variantIds); options.push(lockOptions); return ok({ warehouseId, quantities: new Map(stock.map(([id, n]) => [id, n as NonNegativeInteger])) }); },
    writeStock: async (_warehouse, change) => { written.push(change);
      return ok(change.movements.map(({ move, resultingStock }, index): StockMovement => ({ ...move, resultingStock, id: `m${index}` as StockMovementId, createdAt: new Date(0) }))); },
    ...overrides,
  };
  return { deps, locked, options, written };
}

test("locks each variant once in variantId order and writes the planned change", async () => {
  const f = fixture([[a, 5], [b, 5]]);
  const result = await applyStockMovements(warehouseId, [sale(b, 1), sale(a, 2), sale(b, 3)], f.deps);
  expect(f.locked).toEqual([[a, b]]);
  expect(f.written[0]!.counts).toEqual([{ variantId: a, quantity: 3 }, { variantId: b, quantity: 1 }]);
  expect(result).toMatchObject({ success: true, data: { kind: "applied", movements: [{ variantId: b, resultingStock: 4 }, { variantId: a, resultingStock: 3 }, { variantId: b, resultingStock: 1 }] } });
});

test("a short variant answers short and writes nothing", async () => {
  const f = fixture([[a, 1]]);
  expect(await applyStockMovements(warehouseId, [sale(a, 2), sale(b, 1)], f.deps)).toEqual({ success: true, data: { kind: "short", variantIds: [a, b], stock: new Map([[a, 1]]) } });
  expect(f.written).toEqual([]);
});

test("no moves touch nothing", async () => {
  const f = fixture([]);
  expect(await applyStockMovements(warehouseId, [], f.deps)).toEqual({ success: true, data: { kind: "applied", movements: [] } });
  expect(f.locked).toEqual([]);
});

test("answers the lock and write failures unchanged", async () => {
  const failure = err<Failure>({ code: "PERSISTENCE_UNAVAILABLE", message: "down" });
  expect(await applyStockMovements(warehouseId, [sale(a, 1)], fixture([[a, 1]], { lockStock: async () => failure }).deps)).toBe(failure);
  expect(await applyStockMovements(warehouseId, [sale(a, 1)], fixture([[a, 1]], { writeStock: async () => failure }).deps)).toBe(failure);
});

const countEdit = (variantId: VariantId, setTo: number) => ({ variantId, setTo: setTo as NonNegativeInteger, cause: { kind: "count_edit" as const, userId: "u1" as UserId } });
const initial = (variantId: VariantId, quantity: number) => ({ variantId, initial: quantity as NonNegativeInteger, cause: { kind: "initial_stock" as const, userId: "u1" as UserId } });

test("waits for the rows without product totals unless asked otherwise", async () => {
  const f = fixture([[a, 5]]);
  await applyStockMovements(warehouseId, [sale(a, 1)], f.deps);
  await applyStockMovements(warehouseId, [sale(a, 1)], f.deps, { mode: "skip_locked", productTotals: true });
  expect(f.options).toEqual([{ mode: "wait", productTotals: false }, { mode: "skip_locked", productTotals: true }]);
});

test("a count set to the same number writes nothing", async () => {
  const f = fixture([[a, 5]]);
  expect(await applyStockMovements(warehouseId, [countEdit(a, 5)], f.deps)).toEqual({ success: true, data: { kind: "applied", movements: [] } });
  expect(f.written).toEqual([]);
});

test("a count set records the difference as one movement", async () => {
  const f = fixture([[a, 5]]);
  const result = await applyStockMovements(warehouseId, [countEdit(a, 2)], f.deps);
  expect(f.written[0]!.counts).toEqual([{ variantId: a, quantity: 2 }]);
  expect(result).toMatchObject({ success: true, data: { kind: "applied", movements: [{ variantId: a, quantity: -3, resultingStock: 2, cause: { kind: "count_edit" } }] } });
});

test("a new row of zero is created without a movement", async () => {
  const f = fixture([]);
  expect(await applyStockMovements(warehouseId, [initial(a, 0)], f.deps)).toEqual({ success: true, data: { kind: "applied", movements: [] } });
  expect(f.written).toEqual([{ newRows: [{ variantId: a, quantity: 0 }], counts: [], movements: [] }]);
});
