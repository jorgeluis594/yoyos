import { expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { VariantId } from "@core/src/features/products/domain/product";
import { initialStockMovements, planCountEdits, planStockMoves, type LockedQuantities, type NonZeroInteger, type StockMove } from "@core/src/features/products/domain/stock-movement";

const a = "00000000-0000-4000-8000-00000000000a" as VariantId;
const b = "00000000-0000-4000-8000-00000000000b" as VariantId;
const c = "00000000-0000-4000-8000-00000000000c" as VariantId;
const seller = "seller-1" as UserId;
const order = "00000000-0000-4000-8000-000000000001" as OrderId;
const stock = (entries: [VariantId, number][]): LockedQuantities => new Map(entries.map(([variant, quantity]) => [variant, quantity as NonNegativeInteger]));
const sale = (variantId: VariantId, quantity: number): StockMove => ({ variantId, quantity: -quantity as NonZeroInteger, cause: { kind: "sale", orderId: order } });
const restock = (variantId: VariantId, quantity: number): StockMove => ({ variantId, quantity: quantity as NonZeroInteger, cause: { kind: "cancellation", orderId: order, userId: seller } });

test("plans the new count of each variant in variantId order and each movement's resulting stock in request order", () => {
  const moves = [sale(b, 2), sale(a, 1), sale(b, 3)];
  expect(planStockMoves(moves, stock([[a, 4], [b, 10]]))).toEqual({ kind: "planned", change: {
    counts: [{ variantId: a, quantity: 3 }, { variantId: b, quantity: 5 }],
    movements: [{ move: moves[0], resultingStock: 8 }, { move: moves[1], resultingStock: 3 }, { move: moves[2], resultingStock: 5 }],
  } });
});

test("applies mixed signs of one variant in request order", () => {
  const moves = [restock(a, 3), sale(a, 5)];
  expect(planStockMoves(moves, stock([[a, 2]]))).toEqual({ kind: "planned", change: {
    counts: [{ variantId: a, quantity: 0 }],
    movements: [{ move: moves[0], resultingStock: 5 }, { move: moves[1], resultingStock: 0 }],
  } });
});

test("a move that leaves exactly zero is applied", () => {
  expect(planStockMoves([sale(a, 4)], stock([[a, 4]]))).toMatchObject({ kind: "planned", change: { counts: [{ variantId: a, quantity: 0 }] } });
});

test("refuses every move when one variant would go below zero, counting all of its lines", () => {
  expect(planStockMoves([sale(a, 1), sale(b, 2), sale(b, 2)], stock([[a, 5], [b, 3]]))).toEqual({ kind: "short", variantIds: [b] });
});

test("a variant without a stock row is short, even for an increase", () => {
  expect(planStockMoves([restock(c, 1), sale(a, 1)], stock([[a, 5]]))).toEqual({ kind: "short", variantIds: [c] });
});

test("lists every short variant in variantId order", () => {
  expect(planStockMoves([sale(c, 1), sale(a, 9)], stock([[a, 1]]))).toEqual({ kind: "short", variantIds: [a, c] });
});

test("a stock that would dip below zero before a later increase is short: no movement may leave a negative stock", () => {
  expect(planStockMoves([sale(a, 3), restock(a, 5)], stock([[a, 1]]))).toEqual({ kind: "short", variantIds: [a] });
});

test("count edits record the difference new − current and leave equal counts out", () => {
  const plan = planCountEdits([{ variantId: a, stock: 7 }, { variantId: b, stock: 3 }, { variantId: c, stock: 0 }], stock([[a, 7], [b, 5], [c, 2]]), seller);
  expect(plan).toEqual({ found: 3, change: {
    counts: [{ variantId: b, quantity: 3 }, { variantId: c, quantity: 0 }],
    movements: [
      { move: { variantId: b, quantity: -2, cause: { kind: "count_edit", userId: seller } }, resultingStock: 3 },
      { move: { variantId: c, quantity: -2, cause: { kind: "count_edit", userId: seller } }, resultingStock: 0 },
    ],
  } });
});

test("count edits leave out and do not count a variant without a stock row", () => {
  expect(planCountEdits([{ variantId: a, stock: 4 }, { variantId: b, stock: 1 }], stock([[b, 0]]), seller)).toEqual({ found: 1, change: {
    counts: [{ variantId: b, quantity: 1 }],
    movements: [{ move: { variantId: b, quantity: 1, cause: { kind: "count_edit", userId: seller } }, resultingStock: 1 }],
  } });
});

test("new stock rows record initial stock only above zero", () => {
  expect(initialStockMovements([{ variantId: a, quantity: 5 }, { variantId: b, quantity: 0 }], null)).toEqual([
    { move: { variantId: a, quantity: 5, cause: { kind: "initial_stock", userId: null } }, resultingStock: 5 },
  ]);
});
