import { randomUUID } from "node:crypto";
import pg from "pg";
import { RouterContextProvider, type ActionFunctionArgs } from "react-router";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { app } from "@core/src/app";
import { accountDeletion } from "@core/src/features/account-deletion/composition";
import { privateUserContext } from "@core/app/private-user-context";
import { action as charge } from "@core/app/routes/in-store-sale-charge";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { inStoreSaleTextsEs } from "@core/src/features/in-store-sales/presentation/in-store-sale-texts";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { orders } from "@core/src/features/orders/composition";
import { listConfiguredStockMovements, recordConfiguredStockAdjustment } from "@core/src/composition/stock-movements";
import { permissionsOf, type ReadyAccess } from "@core/src/features/users";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { StockAdjustmentId } from "@core/src/features/products/domain/stock-movement";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const companyId = randomUUID() as CompanyId;
const people: string[] = [];

const call = (path: string, cookie: string, body?: unknown) => fetch(`${base}${path}`, {
  method: body === undefined ? "GET" : "POST", headers: { origin, cookie, "x-order-discounts": "1", ...body === undefined ? {} : { "content-type": "application/json" } },
  ...body === undefined ? {} : { body: JSON.stringify(body) } });
const inTenant = <T>(work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());

async function admin(name: string) {
  const email = `gone-${randomUUID()}@example.test`;
  const fullName = `${name} ${randomUUID()}`;
  expect((await call("/api/auth/sign-up/email", "", { name: fullName, email, password })).status).toBe(200);
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole: "admin", companyAccessActive: true } });
  people.push(id);
  const login = await call("/api/auth/sign-in/email", "", { email, password });
  return { userId: id as UserId, name: fullName, email, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
type Person = Awaited<ReturnType<typeof admin>>;
const register = (person: Person) => ({ companyId, userId: person.userId, currency: "PEN" as const, permissions: permissionsOf("admin"), features: [] });

/** Luis charges at the counter a sale he sold himself, in cash. */
async function sellAtTheCounter(luis: Person, shiftId: RegisterShiftId, variantId: string) {
  const paymentMethodId = randomUUID();
  const at = new Date();
  await inTenant(() => prisma.companyPaymentMethod.create({ data: { id: paymentMethodId, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } }));
  const orderId = randomUUID() as OrderId;
  const amount = { amount: 40, currency: "PEN" };
  const context = new RouterContextProvider();
  context.set(privateUserContext, { permissions: permissionsOf("admin"), features: ["in_store_sales"], company: { id: companyId, country: "PE" }, user: { id: luis.userId, name: luis.name } } as unknown as ReadyAccess);
  const request = new Request("http://localhost/in-store-sale/charge", { method: "POST", body: JSON.stringify({ orderId, shiftId, sellerId: luis.userId,
    items: [{ variantId, quantity: 1 }], expectedTotal: amount, payments: [{ paymentId: randomUUID(), paymentMethodId, amount }], voucher: { kind: "none" } }) });
  expect((await inTenant(() => charge({ context, params: {}, request } as ActionFunctionArgs))).status).toBe(201);
  return orderId;
}

async function sql<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

/** Every table of the database holding the text in any column, read past row level security. */
const tablesHolding = (text: string) => sql(async (client) => {
  const { rows } = await client.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  const found: string[] = [];
  for (const { tablename } of rows) {
    if ((await client.query(`SELECT 1 FROM "${tablename}" t WHERE strpos(t::text, $1) > 0 LIMIT 1`, [text])).rowCount) found.push(tablename);
  }
  return found;
});

/**
 * The copies only a chat writes: a line's snapshot and what a message and a seller's choice removed. Their chats and messages are not needed
 * to see what the deletion does to them, so the foreign keys are off while they are written.
 */
const seedChatCopies = (orderId: string, luis: Person, rosa: Person) => sql(async (client) => {
  const given = (person: Person) => ({ value: { kind: "percent", percent: 10 }, reason: "Cliente frecuente", givenBy: { userId: person.userId, name: person.name } });
  const removed = JSON.stringify({ order: given(luis), lines: [{ itemId: randomUUID(), manual: given(rosa) }, { itemId: randomUUID(), manual: given(luis) }], freeDelivery: null });
  const snapshot = JSON.stringify({ discounts: { promotion: null, manual: given(luis) } });
  await client.query("SET session_replication_role = replica");
  await client.query(`INSERT INTO "OrderItemChange" ("id", "companyId", "orderId", "messageId", "position", "seq", "kind", "before", "after", "decision")
    VALUES ($1, $2, $3, $4, 0, 1, 'quantity_changed', $5, $5, 'applied')`, [randomUUID(), companyId, orderId, randomUUID(), snapshot]);
  await client.query(`INSERT INTO "OrderMessage" ("companyId", "orderId", "messageId", "createdAt", "discountsBefore") VALUES ($1, $2, $3, now(), $4)`, [companyId, orderId, randomUUID(), removed]);
  await client.query(`INSERT INTO "PendingResolution" ("companyId", "id", "chatId", "messageId", "pendingId", "kind", "orderId", "item", "pendingsBefore", "pendingsAfter", "readyBefore", "discountsBefore", "userId", "createdAt")
    VALUES ($1, $2, $3, $4, $5, 'added', $8, '{}', '[]', '[]', false, $6, $7, now())`, [companyId, randomUUID(), randomUUID(), randomUUID(), randomUUID(), removed, rosa.userId, orderId]);
});
const chatCopies = () => sql(async (client) => (await client.query(`SELECT "discountsBefore" AS removed FROM "OrderMessage" WHERE "companyId" = $1
  UNION ALL SELECT "discountsBefore" FROM "PendingResolution" WHERE "companyId" = $1`, [companyId])).rows.map((row) => row.removed));

beforeAll(async () => {
  expect(process.env.MIGRATION_TEST_DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await inTenant(async () => { await createTestCompany({ data: { id: companyId, name: "Kira Store", country: "PE" } }); return null; });
});

afterAll(async () => {
  await sql(async (client) => {
    await client.query("SET session_replication_role = replica");
    const { rows } = await client.query<{ table_name: string }>(`SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name) WHERE table_schema = 'public' AND column_name = 'companyId' AND table_type = 'BASE TABLE' AND table_name <> 'user'`);
    for (const { table_name } of rows) await client.query(`DELETE FROM "${table_name}" WHERE "companyId"::text = $1`, [companyId]);
    await client.query(`DELETE FROM "user" WHERE "id" = ANY($1)`, [people]);
    await client.query(`DELETE FROM "Company" WHERE "id" = $1`, [companyId]);
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function deleteByOperator(email: string) {
  const found = await accountDeletion.find(email);
  if (!found.success) throw new Error(found.error.code);
  expect(await accountDeletion.delete(found.data)).toEqual({ success: true, data: null });
}

test("orders, movements, discounts, expenses, open and closed shifts and a reprinted ticket show the deleted account", async () => {
  const rosa = await admin("Rosa");
  const luis = await admin("Luis");
  const [productId, variantId] = [randomUUID(), randomUUID()];
  await inTenant(() => seedProduct({ id: productId, name: "Polo", qrCode: productId, variants: [{ id: variantId, sku: `POLO-${variantId}`, salePrice: 40, qrCode: variantId, stock: 20n }] }));

  // Luis's order, with a discount on the line and one on the order.
  const orderId = randomUUID() as OrderId;
  const discount = { value: { kind: "percent", percent: 10 }, reason: "Cliente frecuente" };
  expect((await call("/api/orders", luis.cookie, { id: orderId, items: [{ variantId, quantity: 2, discount }], orderDiscount: discount })).status).toBe(201);
  const warehouse = await inTenant(() => prisma.warehouse.findFirstOrThrow({ select: { id: true } }));
  const access = { companyId, userId: luis.userId };
  expect(await inTenant(() => recordConfiguredStockAdjustment({ id: randomUUID() as StockAdjustmentId, warehouseId: warehouse.id as WarehouseId,
    lines: [{ variantId: variantId as VariantId, quantity: 3 }] as unknown as Parameters<typeof recordConfiguredStockAdjustment>[0]["lines"], note: null }, access))).toMatchObject({ success: true });

  // Luis opens and closes a shift with an expense of his, voided by Rosa, and one of Rosa's, voided by him.
  const [closedShift, openShift] = [randomUUID() as RegisterShiftId, randomUUID() as RegisterShiftId];
  const open = (shiftId: RegisterShiftId) => inTenant(() => cashRegister.openRegister({ shiftId, openingAmount: 50, branchId: null }, register(luis)));
  const spend = async (shiftId: RegisterShiftId, person: Person) => {
    const expenseId = randomUUID() as ExpenseId;
    expect(await inTenant(() => cashRegister.recordExpense({ expenseId, shiftId, amount: 5, motive: "Bolsas" }, register(person)))).toMatchObject({ success: true });
    return expenseId;
  };
  const voidBy = async (person: Person, expenseId: ExpenseId) =>
    expect(await inTenant(() => cashRegister.voidExpense({ expenseId }, register(person)))).toMatchObject({ success: true });
  expect(await open(closedShift)).toMatchObject({ success: true });
  const counterSale = await sellAtTheCounter(luis, closedShift, variantId);
  await voidBy(rosa, await spend(closedShift, luis));
  await voidBy(luis, await spend(closedShift, rosa));
  expect(await inTenant(() => cashRegister.closeRegister({ shiftId: closedShift, countedAmount: 90, expectedCash: 90 }, register(luis)))).toMatchObject({ success: true });
  expect(await open(openShift)).toMatchObject({ success: true });
  await spend(openShift, luis);
  await seedChatCopies(orderId, luis, rosa);

  const total = () => inTenant(() => prisma.order.findFirstOrThrow({ where: { id: orderId }, select: { total: true, discountAmount: true, sellerId: true } }));
  const before = await total();
  expect((await tablesHolding(luis.name)).sort()).toEqual(["Order", "OrderItem", "OrderItemChange", "OrderMessage", "PendingResolution", "RegisterShift", "user"]);

  await deleteByOperator(luis.email);
  // The open session no longer works, and the address can register again.
  expect((await call("/api/me", luis.cookie)).status).toBe(401);
  expect((await call("/api/auth/sign-up/email", "", { name: "Luis", email: luis.email, password })).status).toBe(200);

  expect(await tablesHolding(luis.name)).toEqual([]);
  expect(await total()).toEqual(before);
  const order = await (await call(`/api/orders/${orderId}/aggregate`, rosa.cookie)).json();
  expect(order.discounts.order.givenBy).toEqual({ userId: luis.userId, name: "" });
  expect(order.discounts.lines[0].manual.givenBy).toEqual({ userId: luis.userId, name: "" });
  for (const removed of await chatCopies()) {
    expect(removed.order.givenBy.name).toBe("");
    expect(removed.lines.map((line: { manual: { givenBy: { name: string } } }) => line.manual.givenBy.name)).toEqual([rosa.name, ""]);
  }
  const movements = await inTenant(() => listConfiguredStockMovements({ variantId: variantId as VariantId, kind: null, page: 1 }, { companyId, userId: rosa.userId }, [warehouse.id as WarehouseId]));
  if (!movements.success) throw new Error(movements.error.message);
  expect(movements.data.items.filter((item) => item.kind !== "initial_stock").map((item) => item.actor)).toEqual([{ kind: "deleted_account" }, { kind: "deleted_account" }]);
  expect((await inTenant(() => inStoreSales.ticket(counterSale, { companyId, userId: rosa.userId, country: "PE", companyName: "Kira Store", features: [] },
    { texts: inStoreSaleTextsEs.ticket, money: (value) => `S/ ${value.toFixed(2)}` }))).success).toBe(true);

  const closed = await inTenant(() => cashRegister.readShift({ shiftId: closedShift }, { companyId, userId: rosa.userId, mayReviewShifts: true }));
  if (!closed.success) throw new Error(closed.error.message);
  expect(closed.data).toMatchObject({ openedByName: "", closedByName: "" });
  expect(closed.data.summary.bySeller).toMatchObject([{ userId: luis.userId, name: "", amount: { amount: 40 } }]);
  expect(closed.data.summary.soldAmount.amount).toBe(40);
  expect(closed.data.summary.expenses.map((expense) => [expense.recordedByName, expense.voided?.byName])).toEqual([["", rosa.name], [rosa.name, ""]]);
  const current = await inTenant(() => cashRegister.readRegister(null, register(rosa)));
  if (!current.success || current.data.status !== "open") throw new Error("Expected the open register");
  expect(current.data.shift.openedByName).toBe("");
  expect(current.data.summary.expenses.map((expense) => expense.recordedByName)).toEqual([""]);
  expect(await inTenant(() => cashRegister.closeRegister({ shiftId: openShift, countedAmount: 45, expectedCash: 45 }, register(rosa))))
    .toMatchObject({ success: true, data: { openedByName: "", closedByName: rosa.name } });
  expect(await inTenant(() => orders.getAggregate(orderId, { companyId, userId: rosa.userId }))).toMatchObject({ success: true });
});

test("refuses the only active administrator, deletes an account without a business whole and finds no deleted one", async () => {
  const sole = await admin("Marta");
  // The first test left Rosa administering the business: she is deactivated so Marta is alone.
  await systemPrisma.user.updateMany({ where: { companyId, id: { not: sole.userId }, deletedAt: null }, data: { companyAccessActive: false } });
  expect(await accountDeletion.find(sole.email.toUpperCase())).toMatchObject({ success: false, error: { code: "SOLE_ADMINISTRATOR", companyId } });

  const email = `loose-${randomUUID()}@example.test`;
  expect((await call("/api/auth/sign-up/email", "", { name: "Eva", email, password })).status).toBe(200);
  await deleteByOperator(email);
  expect(await systemPrisma.user.count({ where: { email } })).toBe(0);
  expect(await accountDeletion.find(email)).toMatchObject({ success: false, error: { code: "ACCOUNT_NOT_FOUND" } });
});

test("finds only the account with exactly that email: an underscore stands for no other character", async () => {
  const id = randomUUID();
  const [dotted, underscored] = [`ana.${id}@example.test`, `ana_${id}@example.test`];
  const signUp = async (email: string) => expect((await call("/api/auth/sign-up/email", "", { name: "Ana", email, password })).status).toBe(200);

  await signUp(dotted);
  expect(await accountDeletion.find(underscored)).toMatchObject({ success: false, error: { code: "ACCOUNT_NOT_FOUND" } });
  await signUp(underscored);
  expect(await accountDeletion.find(underscored.toUpperCase())).toMatchObject({ success: true, data: { email: underscored } });

  await deleteByOperator(dotted);
  await deleteByOperator(underscored);
});
