import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { OrderId } from "@core/src/features/orders";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { StockMovementId, StockMovementKind } from "@core/src/features/products/domain/stock-movement";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { listStockMovements, type ListStockMovementsDependencies, type OrderReference, type StoredMovementRow } from "@core/src/features/products/application/list-stock-movements";

const access = { companyId: "00000000-0000-4000-8000-000000000001" as CompanyId, userId: "u1" as UserId };
const variant = { id: "00000000-0000-4000-8000-00000000000a" as VariantId, productId: "p" as ProductId, productName: "Polo", optionValues: ["M", "Azul"], status: "active", productHidden: false };
const orderId = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}` as OrderId;
const row = (kind: StockMovementKind, extra: Partial<StoredMovementRow> = {}): StoredMovementRow =>
  ({ id: `m-${kind}` as StockMovementId, createdAt: new Date(0), kind, variant, quantity: 1, resultingStock: 1, orderId: null, userId: null, note: null, warehouseId: "00000000-0000-4000-8000-0000000000aa" as WarehouseId, ...extra });

function run(rows: StoredMovementRow[], orders: Record<string, OrderReference> = {}, names: Record<string, string> = { u1: "Ana", seller: "Beto" }, overrides: Partial<ListStockMovementsDependencies> = {}) {
  return listStockMovements({ variantId: null, kind: null, page: 1 }, access, {
    pageSize: 20,
    readMovementPage: async () => ok({ rows, total: rows.length, variant: null }),
    findOrderReferences: async (ids) => ok(new Map(ids.flatMap((id) => orders[id] ? [[id, orders[id]!] as const] : []))),
    findUserNames: async () => ok(new Map(Object.entries(names) as [UserId, string][])),
    ...overrides,
  });
}

test("shows the order seller on a sale of a manual order and the customer on catalog and WhatsApp sales", async () => {
  const result = await run(
    [row("sale", { orderId: orderId(1) }), row("sale", { orderId: orderId(2) }), row("sale", { orderId: orderId(3) })],
    { [orderId(1)]: { number: 1, source: "manual", sellerId: "seller" as UserId }, [orderId(2)]: { number: 2, source: "catalog", sellerId: null }, [orderId(3)]: { number: 3, source: "whatsapp", sellerId: "seller" as UserId } });
  expect(result.success && result.data.items.map((item) => [item.saleOrigin, item.actor, item.order?.number])).toEqual([
    ["manual", { kind: "user", userId: "seller", name: "Beto" }, 1], ["catalog", { kind: "customer" }, 2], ["whatsapp", { kind: "customer" }, 3]]);
});

test("shows the acting user on cancellations, order edits, adjustments and count edits", async () => {
  const result = await run([row("cancellation", { orderId: orderId(1), userId: "u1" as UserId }), row("order_edit", { orderId: orderId(1), userId: "u1" as UserId }),
    row("adjustment", { userId: "u1" as UserId, note: "Conteo" }), row("count_edit", { userId: "u1" as UserId })], { [orderId(1)]: { number: 1, source: "manual", sellerId: "seller" as UserId } });
  expect(result.success && result.data.items.every((item) => item.actor.kind === "user" && item.actor.name === "Ana")).toBe(true);
  expect(result.success && result.data.items[2]!.note).toBe("Conteo");
});

test("shows the customer on an order edit without a user: a buyer's message made it", async () => {
  const result = await run([row("order_edit", { orderId: orderId(1) })], { [orderId(1)]: { number: 1, source: "whatsapp", sellerId: null } });
  expect(result.success && result.data.items[0]).toMatchObject({ actor: { kind: "customer" }, saleOrigin: null, order: { number: 1 } });
});

test("shows no user on the deployment initial stock", async () => {
  const result = await run([row("initial_stock")]);
  expect(result.success && result.data.items[0]!.actor).toEqual({ kind: "none" });
});

test("shows a sale of a deleted order without an order link", async () => {
  const result = await run([row("sale", { orderId: orderId(9) })]);
  expect(result.success && result.data.items[0]).toMatchObject({ actor: { kind: "none" }, order: null, saleOrigin: null });
});

test("fails the page when the user names cannot be read", async () => {
  const result = await run([row("adjustment", { userId: "u1" as UserId })], {}, {}, { findUserNames: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("looks up orders and users once for the page, never per row", async () => {
  let orderCalls = 0, userCalls = 0;
  await run([row("sale", { orderId: orderId(1) }), row("sale", { orderId: orderId(1) }), row("count_edit", { userId: "u1" as UserId })], { [orderId(1)]: { number: 1, source: "manual", sellerId: "seller" as UserId } }, undefined, {
    findOrderReferences: async () => { orderCalls++; return ok(new Map([[orderId(1), { number: 1, source: "manual" as const, sellerId: "seller" as UserId }]])); },
    findUserNames: async () => { userCalls++; return ok(new Map()); } });
  expect([orderCalls, userCalls]).toEqual([1, 1]);
});

test("shows a deleted account instead of an empty name", async () => {
  const result = await run([row("adjustment", { userId: "u1" as UserId }), row("sale", { orderId: orderId(1) })],
    { [orderId(1)]: { number: 1, source: "in_store", sellerId: "seller" as UserId } }, { u1: "", seller: "" });
  expect(result.success && result.data.items.map((item) => item.actor)).toEqual([{ kind: "deleted_account" }, { kind: "deleted_account" }]);
});
