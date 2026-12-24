import { randomUUID } from "node:crypto";
import { afterAll, expect, test, vi } from "vitest";
import { err } from "@shared/functional";
import type { UserId } from "@shared/identity";
import { stockAdjustmentResponseSchema, stockApiErrorSchema, stockMovementListResponseSchema, stockVariantSearchResponseSchema } from "@shared/contracts/stock";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { adminSql } from "@core/tests/support/admin-sql";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { applyStockMovements } from "@core/src/features/products/stock-writer";
import { orders, stockRegistry } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PaymentId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { NonZeroInteger, StockMove } from "@core/src/features/products/domain/stock-movement";
import type { VariantId } from "@core/src/features/products/domain/product";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Stock test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const fixtures: { cleanup: () => Promise<void> }[] = [];

async function call(path: string, cookie: string, method = "GET", input?: unknown) {
  return fetch(`${base}${path}`, { method, headers: { origin, cookie, ...(input === undefined ? {} : { "content-type": "application/json" }) },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
}

async function seller() {
  const companyId = randomUUID() as CompanyId;
  const email = `stock-api-${randomUUID()}@example.test`;
  const password = "test-password-123";
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "API Stock", country: "PE" } }); });
  const headers = { origin, "content-type": "application/json" };
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers, body: JSON.stringify({ name: "Ana Vendedora", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as UserId;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers, body: JSON.stringify({ email, password }) });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Stock test session missing");
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  const result = { companyId, userId, cookie, run, async cleanup() {
    await adminSql(`DELETE FROM "StockMovement" WHERE "companyId" = $1::uuid`, [companyId]);
    await adminSql(`DELETE FROM "StockAdjustment" WHERE "companyId" = $1::uuid`, [companyId]);
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.chat.deleteMany();
      await prisma.contact.deleteMany();
      await deleteSeededProducts();
      await systemPrisma.user.delete({ where: { id: userId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
  fixtures.push(result);
  return result;
}
type Seller = Awaited<ReturnType<typeof seller>>;

/** «Polo» with «M / Azul» and «L / Azul» at the given stocks. */
async function polo(s: Seller, stocks: [number, number], extra: { hidden?: boolean; inactive?: boolean } = {}) {
  return s.run(async () => {
    const seeded = await seedProduct({ name: "Polo", hidden: extra.hidden ?? false, options: [{ name: "Talla", values: ["M", "L"] }, { name: "Color", values: ["Azul"] }],
      variants: [{ attributes: { Talla: "M", Color: "Azul" }, stock: stocks[0], salePrice: 10, sku: "POLO-M" },
        { attributes: { Talla: "L", Color: "Azul" }, stock: stocks[1], salePrice: 10, sku: "POLO-L", status: extra.inactive ? "inactive" : "active" }] });
    return seeded.variantIds as [VariantId, VariantId];
  });
}

const stockOf = (s: Seller, variantId: string) => s.run(async () => Number((await prisma.warehouseStock.findFirstOrThrow({ where: { variantId } })).quantity));
const adjustment = (lines: [string, number][], note: string | null = null, id: string = randomUUID()) =>
  ({ id, lines: lines.map(([variantId, quantity]) => ({ variantId, quantity })), note });
const history = async (s: Seller, query = "") => stockMovementListResponseSchema.parse(await (await call(`/api/stock/movements${query}`, s.cookie)).json());

afterAll(async () => {
  server.close();
  for (const entry of fixtures.reverse()) await entry.cleanup();
});

test("an adjustment of +12 and +6 answers 201 and the history lists both on top with the note and the user", async () => {
  const s = await seller();
  const [m, l] = await polo(s, [8, 3]);
  const response = await call("/api/stock/adjustments", s.cookie, "POST", adjustment([[m, 12], [l, 6]], "Llegó mercadería"));
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(stockAdjustmentResponseSchema.parse(await response.json()).movements).toEqual([{ variantId: m, quantity: 12, resultingStock: 20 }, { variantId: l, quantity: 6, resultingStock: 9 }]);
  expect([await stockOf(s, m), await stockOf(s, l)]).toEqual([20, 9]);
  const page = await history(s);
  expect(page.items.slice(0, 2).map((item) => [item.kind, item.variant.id, item.quantity, item.resultingStock, item.note, item.actor])).toEqual([
    ["adjustment", l, 6, 9, "Llegó mercadería", { kind: "user", name: "Ana Vendedora" }], ["adjustment", m, 12, 20, "Llegó mercadería", { kind: "user", name: "Ana Vendedora" }]]);
  expect(page.items[0]!.variant).toMatchObject({ productName: "Polo", optionValues: ["L", "Azul"] });
});

test("an adjustment of −5 on stock 3 and +2 answers 422 with the short line and changes nothing", async () => {
  const s = await seller();
  const [m, l] = await polo(s, [3, 9]);
  const response = await call("/api/stock/adjustments", s.cookie, "POST", adjustment([[m, -5], [l, 2]]));
  expect(response.status).toBe(422);
  expect(stockApiErrorSchema.parse(await response.json())).toMatchObject({ code: "INSUFFICIENT_STOCK", lines: [{ variantId: m, available: 3 }] });
  expect([await stockOf(s, m), await stockOf(s, l)]).toEqual([3, 9]);
  expect((await history(s, "?kind=adjustment")).total).toBe(0);
  expect(await s.run(async () => await prisma.stockAdjustment.count())).toBe(0);
});

test("an adjustment of +5 deducts the waiting order in the same transaction and leaves stock 3 with the adjustment row", async () => {
  const s = await seller();
  const [m] = await polo(s, [0, 0]);
  const orderId = randomUUID() as OrderId;
  await s.run(async () => {
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: m, quantity: 2 as PositiveInteger }] }, { companyId: s.companyId, userId: s.userId });
    if (!created.success) throw new Error(created.error.message);
    const paid = await orders.registerPayment({ orderId, paymentId: randomUUID() as PaymentId, amount: { amount: 20, currency: "PEN" },
      choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, { companyId: s.companyId, userId: s.userId });
    expect(paid).toMatchObject({ success: true, data: { order: { stockDeducted: false } } });
  });
  const id = randomUUID();
  expect((await call("/api/stock/adjustments", s.cookie, "POST", adjustment([[m, 5]], null, id))).status).toBe(201);
  expect(await s.run(async () => (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).stockDeducted)).toBe(true);
  expect(await stockOf(s, m)).toBe(3);
  expect(await s.run(async () => await prisma.stockAdjustment.findUnique({ where: { id } }))).not.toBeNull();
  expect((await history(s, `?variantId=${m}&kind=adjustment`)).items).toMatchObject([{ kind: "adjustment", quantity: 5, resultingStock: 5 }]);
});

test("the sale of an order served by an adjustment is listed above the adjustment", async () => {
  const s = await seller();
  const [m] = await polo(s, [0, 0]);
  const orderId = randomUUID() as OrderId;
  await s.run(async () => {
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: m, quantity: 2 as PositiveInteger }] }, { companyId: s.companyId, userId: s.userId });
    if (!created.success) throw new Error(created.error.message);
    const paid = await orders.registerPayment({ orderId, paymentId: randomUUID() as PaymentId, amount: { amount: 20, currency: "PEN" },
      choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, { companyId: s.companyId, userId: s.userId });
    expect(paid).toMatchObject({ success: true, data: { order: { stockDeducted: false } } });
  });
  expect((await call("/api/stock/adjustments", s.cookie, "POST", adjustment([[m, 5]]))).status).toBe(201);
  const page = await history(s, `?variantId=${m}`);
  expect(page.items.slice(0, 2).map((item) => [item.kind, item.quantity, item.resultingStock, item.order?.id ?? null, item.actor.kind])).toEqual([
    ["sale", -2, 3, orderId, "user"], ["adjustment", 5, 5, null, "user"]]);
  expect(page.items[0]!.saleOrigin).toBe("manual");
});

test("resending the same adjustment id answers 409 and stock changes once", async () => {
  const s = await seller();
  const [m, l] = await polo(s, [1, 1]);
  const body = adjustment([[m, 4], [l, -1]]);
  expect((await call("/api/stock/adjustments", s.cookie, "POST", body)).status).toBe(201);
  const again = await call("/api/stock/adjustments", s.cookie, "POST", body);
  expect(again.status).toBe(409);
  expect(stockApiErrorSchema.parse(await again.json()).code).toBe("ADJUSTMENT_ALREADY_RECORDED");
  expect([await stockOf(s, m), await stockOf(s, l)]).toEqual([5, 0]);
  expect((await history(s, "?kind=adjustment")).total).toBe(2);
});

test("two concurrent sends of the same adjustment change stock once", async () => {
  const s = await seller();
  const [m] = await polo(s, [1, 1]);
  const body = adjustment([[m, 4]]);
  const statuses = (await Promise.all([call("/api/stock/adjustments", s.cookie, "POST", body), call("/api/stock/adjustments", s.cookie, "POST", body)])).map((response) => response.status).sort();
  expect(statuses).toEqual([201, 409]);
  expect(await stockOf(s, m)).toBe(5);
  expect((await history(s, "?kind=adjustment")).total).toBe(1);
});

test("a transaction-ending failure while serving answers 503 and saves neither the adjustment nor its stock", async () => {
  const s = await seller();
  const [m] = await polo(s, [2, 2]);
  const serving = vi.spyOn(stockRegistry, "product_stock_increased").mockImplementation(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "closed", transactionEnding: true as const }));
  try {
    const body = adjustment([[m, 5]]);
    const response = await call("/api/stock/adjustments", s.cookie, "POST", body);
    expect(response.status).toBe(503);
    expect(stockApiErrorSchema.parse(await response.json()).code).toBe("SERVICE_UNAVAILABLE");
    expect(await stockOf(s, m)).toBe(2);
    expect(await s.run(async () => await prisma.stockAdjustment.count())).toBe(0);
    serving.mockRestore();
    expect((await call("/api/stock/adjustments", s.cookie, "POST", body)).status).toBe(201);
  } finally { serving.mockRestore(); }
});

test("a variant of another company answers 422 variant not found", async () => {
  const mine = await seller();
  const theirs = await seller();
  const [m] = await polo(theirs, [5, 5]);
  const [own] = await polo(mine, [5, 5]);
  const response = await call("/api/stock/adjustments", mine.cookie, "POST", adjustment([[own, 1], [m, 1]]));
  expect(response.status).toBe(422);
  expect(stockApiErrorSchema.parse(await response.json())).toMatchObject({ code: "VARIANT_NOT_FOUND", lines: [{ variantId: m }] });
  expect(await stockOf(mine, own)).toBe(5);
  expect(await stockOf(theirs, m)).toBe(5);
  const other = await history(mine, `?variantId=${m}`);
  expect(other).toMatchObject({ items: [], total: 0, variant: null });
});

test("filtering by sale lists catalog, WhatsApp and manual sales and nothing else", async () => {
  const s = await seller();
  const [m, l] = await polo(s, [50, 50]);
  const ids = { manual: randomUUID() as OrderId, catalog: randomUUID() as OrderId, whatsapp: randomUUID() as OrderId };
  await s.run(async () => {
    const context = { companyId: s.companyId, userId: s.userId };
    for (const id of Object.values(ids)) {
      const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id, items: [{ variantId: m, quantity: 1 as PositiveInteger }] }, context);
      if (!created.success) throw new Error(created.error.message);
    }
    await prisma.order.update({ where: { id: ids.catalog }, data: { fromCatalog: true } });
    const contact = await prisma.contact.create({ data: { whatsappAccountId: "111@lid", whatsappLid: "222@lid" } });
    const chat = await prisma.chat.create({ data: { contactId: contact.id } });
    await prisma.order.update({ where: { id: ids.whatsapp }, data: { chatId: chat.id } });
    const sale = (orderId: OrderId, variantId: VariantId): StockMove => ({ variantId, quantity: -1 as NonZeroInteger, cause: { kind: "sale", orderId } });
    const applied = await withinTransaction(async () => applyStockMovements([sale(ids.manual, m), sale(ids.catalog, m), sale(ids.whatsapp, l)]));
    if (!applied.success) throw new Error("seed failed");
  });
  expect((await call("/api/stock/adjustments", s.cookie, "POST", adjustment([[m, 1]]))).status).toBe(201);
  const page = await history(s, "?kind=sale");
  expect(page.total).toBe(3);
  expect(page.items.map((item) => [item.saleOrigin, item.actor.kind === "user" ? item.actor.name : item.actor.kind, item.order?.id]).sort()).toEqual([
    ["catalog", "customer", ids.catalog], ["manual", "Ana Vendedora", ids.manual], ["whatsapp", "customer", ids.whatsapp]].sort());
});

test("the history pages 20 movements newest first with the total", async () => {
  const s = await seller();
  const [m] = await polo(s, [0, 0]);
  for (let index = 1; index <= 22; index += 1) expect((await call("/api/stock/adjustments", s.cookie, "POST", adjustment([[m, index]]))).status).toBe(201);
  const first = await history(s);
  expect(first).toMatchObject({ page: 1, pageSize: 20, total: 22 });
  expect(first.items).toHaveLength(20);
  expect(first.items[0]!.quantity).toBe(22);
  const second = await history(s, "?page=2");
  expect(second.items.map((item) => item.quantity)).toEqual([2, 1]);
  expect((await call("/api/stock/movements?page=0", s.cookie)).status).toBe(400);
  expect((await call("/api/stock/movements?kind=bogus", s.cookie)).status).toBe(400);
});

test("the variant search includes inactive variants and hidden products with their stock", async () => {
  const s = await seller();
  const [m, l] = await polo(s, [7, 2], { hidden: true, inactive: true });
  const response = await call("/api/stock/variants?search=polo", s.cookie);
  expect(response.status).toBe(200);
  const { products } = stockVariantSearchResponseSchema.parse(await response.json());
  expect(products).toHaveLength(1);
  expect(products[0]).toMatchObject({ name: "Polo", hidden: true, hasOptions: true });
  expect(products[0]!.variants.map((variant) => [variant.id, variant.optionValues, variant.sku, variant.stock, variant.status])).toEqual([
    [m, ["M", "Azul"], "POLO-M", 7, "active"], [l, ["L", "Azul"], "POLO-L", 2, "inactive"]]);
  expect(stockVariantSearchResponseSchema.parse(await (await call("/api/stock/variants?search=POLO-L", s.cookie)).json()).products).toHaveLength(1);
  expect((await call("/api/stock/variants?search=", s.cookie)).status).toBe(400);
  expect((await call("/api/stock/variants?search=zzz", s.cookie)).status).toBe(200);
});

test("requests without a session or with an invalid body are refused", async () => {
  const s = await seller();
  const [m] = await polo(s, [1, 1]);
  expect((await fetch(`${base}/api/stock/movements`, { headers: { origin } })).status).toBe(401);
  expect((await call("/api/stock/adjustments", s.cookie, "POST", { ...adjustment([[m, 0]]) })).status).toBe(400);
  expect((await call("/api/stock/adjustments", s.cookie, "POST", { ...adjustment([[m, 1], [m, 2]]) })).status).toBe(400);
  expect((await call("/api/stock/adjustments", s.cookie, "POST", { ...adjustment([[m, 1]]), extra: 1 })).status).toBe(400);
});
