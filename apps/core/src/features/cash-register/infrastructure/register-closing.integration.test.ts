import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { err } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { RouterContextProvider } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { permissionsOf } from "@core/src/features/users";
import { action, loader } from "@core/app/routes/cash-register-data";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { closedShiftResponseSchema, expenseResponseSchema, registerStateSchema } from "@core/src/features/cash-register/presentation/schemas";
import { createConfiguredOrder, orders } from "@core/src/features/orders/composition";
import type { OrderId, PaymentId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { VariantId } from "@core/src/features/products/domain/product";

const cleanups: (() => Promise<void>)[] = [];
type MethodKind = "cash" | "card";

/** A store with Ana and Rosa, a product of S/ 1, a «Efectivo» and a «Tarjeta» method, and its register closed. */
async function createStore() {
  const companyId = randomUUID() as CompanyId;
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "Closing", country: "PE" } }); });
  const user = async (name: string) => {
    const id = `closing-${randomUUID()}` as UserId;
    await systemPrisma.user.create({ data: { id, name, email: `${id}@example.test`, emailVerified: true, companyId, companyRole: "seller" } });
    return id;
  };
  const ana = await user("Ana"), rosa = await user("Rosa");
  const variantId = await withTenantIsolation(companyId, async () => (await seedProduct({ name: "Gorra", variants: [{ attributes: { Talla: "U" }, salePrice: 1, stock: 100000 }] })).variantIds[0]! as VariantId);
  const methods = { cash: randomUUID() as PaymentMethodId, card: randomUUID() as PaymentMethodId };
  await withTenantIsolation(companyId, async () => {
    const at = new Date();
    for (const [position, [kind, name]] of ([["cash", "Efectivo"], ["card", "Tarjeta"]] as const).entries())
      await prisma.companyPaymentMethod.create({ data: { id: methods[kind], kind, name, nameKey: kind, visibleToBuyers: false, position, details: {}, createdAt: at, updatedAt: at } });
  });
  cleanups.push(async () => {
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await deleteSeededProducts(); await prisma.order.deleteMany();
      await prisma.registerExpense.deleteMany(); await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany(); await prisma.companyPaymentMethod.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  });
  return { companyId, ana, rosa, variantId, methods };
}
type Store = Awaited<ReturnType<typeof createStore>>;

const inStore = <T>(store: Store, work: () => Promise<T>) => withTenantIsolation(store.companyId, work);
const access = (store: Store, userId: UserId = store.ana) => ({ companyId: store.companyId, userId, currency: "PEN" as const,
  permissions: permissionsOf("admin"), features: [] });

async function open(store: Store, openingAmount = 50, userId = store.ana) {
  const shiftId = randomUUID() as RegisterShiftId;
  const opened = await inStore(store, () => cashRegister.openRegister({ shiftId, openingAmount, branchId: null }, access(store, userId)));
  if (!opened.success) throw new Error(opened.error.message);
  return shiftId;
}

/** A charge: the shift is shared first, then the order is created, as the in-store sale does. `locked` runs while the shift is held. */
function charge(store: Store, shiftId: RegisterShiftId, amount: number, kind: MethodKind = "cash", locked: () => Promise<void> = async () => {}) {
  const orderId = randomUUID() as OrderId, paymentId = randomUUID() as PaymentId;
  return inStore(store, async () => {
    const result = await withinTransaction(async () => {
      const shift = await cashRegister.lockOpenShift(shiftId);
      if (!shift.success) return shift;
      if (!shift.data) return err({ code: "REGISTER_CLOSED" as const, message: "Closed" });
      await locked();
      return createConfiguredOrder({ place: { kind: "main" }, id: orderId, pricing: "regular", items: [{ variantId: store.variantId, quantity: amount as PositiveInteger }],
        inStore: { shiftId, sellerId: store.ana, expectedTotal: { amount, currency: "PEN" } },
        payments: [{ paymentId, amount: { amount, currency: "PEN" }, choice: { kind: "listed", paymentMethodId: store.methods[kind] }, deductStockIfPartial: false }],
        deliverImmediately: true }, { companyId: store.companyId, userId: store.ana });
    });
    return { orderId, paymentId, result };
  });
}
async function sell(store: Store, shiftId: RegisterShiftId, amount: number, kind: MethodKind = "cash") {
  const sold = await charge(store, shiftId, amount, kind);
  if (!sold.result.success) throw new Error(sold.result.error.message);
  return sold;
}

const spend = (store: Store, shiftId: RegisterShiftId, amount: number, expenseId = randomUUID() as ExpenseId) =>
  inStore(store, () => cashRegister.recordExpense({ expenseId, shiftId, amount, motive: "Taxi" }, access(store)));
const close = (store: Store, shiftId: RegisterShiftId, countedAmount: number, expectedCash: number, userId = store.ana) =>
  inStore(store, () => cashRegister.closeRegister({ shiftId, countedAmount, expectedCash }, access(store, userId)));
const read = async (store: Store) => {
  const state = await inStore(store, () => cashRegister.readRegister(null, access(store)));
  if (!state.success || state.data.status !== "open") throw new Error("Register not open");
  return state.data;
};
const stored = (store: Store, shiftId: RegisterShiftId, userId = store.ana) =>
  inStore(store, () => cashRegister.readShift({ shiftId }, { ...access(store, userId), mayReviewShifts: false }));

const gate = () => { let release!: () => void; const passed = new Promise<void>((resolve) => { release = resolve; }); return { passed, release }; };
const pause = () => new Promise((resolve) => setTimeout(resolve, 300));

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await systemPrisma.$disconnect();
});

test("a sale charged while closing is in the summary or is refused", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const held = gate(), release = gate();
  const charging = charge(store, shiftId, 150, "card", async () => { held.release(); await release.passed; });
  await held.passed;
  const closing = close(store, shiftId, 50, 50);
  await pause();
  release.release();
  expect((await charging).result.success).toBe(true);
  expect(await closing).toMatchObject({ success: true, data: { summary: { salesCount: 1, soldAmount: { amount: 150 } } } });
  expect((await charge(store, shiftId, 1)).result).toMatchObject({ success: false, error: { code: "REGISTER_CLOSED" } });
});

test("an expense recorded while closing is in the summary or is refused", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const [spent, closed] = await Promise.all([spend(store, shiftId, 15), close(store, shiftId, 50, 50)]);
  if (closed.success) expect(spent).toMatchObject({ success: false, error: { code: "SHIFT_CLOSED" } });
  else {
    expect(spent.success).toBe(true);
    expect(closed.error).toMatchObject({ code: "EXPECTED_CASH_CHANGED", expectedCash: { amount: 35 } });
  }
});

test("closing is refused when the expected cash changed", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  await sell(store, shiftId, 89);
  await spend(store, shiftId, 15);
  expect((await read(store)).summary.cash.expected.amount).toBe(124);
  await sell(store, shiftId, 89);
  expect(await close(store, shiftId, 120, 124)).toMatchObject({ success: false, error: { code: "EXPECTED_CASH_CHANGED", expectedCash: { amount: 213 } } });
  expect(await close(store, shiftId, 210, 213)).toMatchObject({ success: true, data: { expectedCash: { amount: 213 }, difference: { amount: -3 } } });
});

test("a card sale does not refuse the closing", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  await sell(store, shiftId, 89);
  await spend(store, shiftId, 15);
  await sell(store, shiftId, 150, "card");
  expect(await close(store, shiftId, 120, 124)).toMatchObject({ success: true, data: { countedAmount: { amount: 120 }, difference: { amount: -4 },
    summary: { salesCount: 2, soldAmount: { amount: 239 }, byMethod: [{ name: "Efectivo", amount: { amount: 89 } }, { name: "Tarjeta", amount: { amount: 150 } }] } } });
});

test("a closed summary does not change with later payments or names", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const sold = await sell(store, shiftId, 89);
  const closed = await close(store, shiftId, 139, 139);
  if (!closed.success) throw new Error(closed.error.message);
  const voided = await inStore(store, () => orders.voidPayment({ orderId: sold.orderId, paymentId: sold.paymentId }, { companyId: store.companyId, userId: store.ana }));
  expect(voided.success).toBe(true);
  await inStore(store, async () => { await prisma.companyPaymentMethod.update({ where: { id: store.methods.cash }, data: { name: "Sencillo" } }); });
  await systemPrisma.user.update({ where: { id: store.ana }, data: { name: "Ana María" } });
  expect(await stored(store, shiftId)).toEqual(closed);
});

test("closing twice by the same person returns the same shift", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const first = await close(store, shiftId, 45, 50);
  expect(first.success).toBe(true);
  expect(await close(store, shiftId, 45, 50)).toEqual(first);
});

test("closing after someone else says who closed it", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const [first, second] = await Promise.all([close(store, shiftId, 50, 50, store.rosa), close(store, shiftId, 50, 50, store.ana)]);
  const refused = first.success ? second : first;
  expect([first.success, second.success].filter(Boolean)).toHaveLength(1);
  expect(refused).toMatchObject({ success: false, error: { code: "SHIFT_ALREADY_CLOSED", closedByName: first.success ? "Rosa" : "Ana" } });
  expect(await close(store, randomUUID() as RegisterShiftId, 0, 0)).toMatchObject({ success: false, error: { code: "SHIFT_NOT_FOUND" } });
});

test("repeating an expense records it once", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const expenseId = randomUUID() as ExpenseId;
  const [first, second] = await Promise.all([spend(store, shiftId, 15, expenseId), spend(store, shiftId, 15, expenseId)]);
  expect(first.success).toBe(true);
  expect(second).toEqual(first);
  expect(await spend(store, shiftId, 16, expenseId)).toMatchObject({ success: false, error: { code: "EXPENSE_ID_CONFLICT" } });
  expect((await read(store)).summary.expenses).toHaveLength(1);
  await close(store, shiftId, 35, 35);
  // The stored expense is still answered after the closing.
  expect(await spend(store, shiftId, 15, expenseId)).toEqual(first);
  expect(await spend(store, shiftId, 15)).toMatchObject({ success: false, error: { code: "SHIFT_CLOSED" } });
});

test("voiding twice voids once", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const expenseId = randomUUID() as ExpenseId, other = randomUUID() as ExpenseId;
  await spend(store, shiftId, 150, expenseId);
  await spend(store, shiftId, 5, other);
  const voidIt = (id: ExpenseId, userId = store.rosa) => inStore(store, () => cashRegister.voidExpense({ expenseId: id }, access(store, userId)));
  const first = await voidIt(expenseId);
  expect(first).toMatchObject({ success: true, data: { voided: { by: store.rosa } } });
  expect(await voidIt(expenseId, store.ana)).toEqual(first);
  expect((await read(store)).summary).toMatchObject({ cash: { expected: { amount: 45 } }, expenses: [{ voided: { byName: "Rosa" } }, { voided: null }] });
  expect(await voidIt(randomUUID() as ExpenseId)).toMatchObject({ success: false, error: { code: "EXPENSE_NOT_FOUND" } });
  await close(store, shiftId, 45, 45);
  expect(await voidIt(other)).toMatchObject({ success: false, error: { code: "SHIFT_CLOSED" } });
  expect(await voidIt(expenseId)).toEqual(first);
});

test("a payment recorded after closing enters no shift", async () => {
  const store = await createStore();
  const shiftId = await open(store);
  const sold = await sell(store, shiftId, 89);
  await inStore(store, () => orders.voidPayment({ orderId: sold.orderId, paymentId: sold.paymentId }, { companyId: store.companyId, userId: store.ana }));
  const closed = await close(store, shiftId, 50, 50);
  expect(closed).toMatchObject({ success: true, data: { summary: { salesCount: 0 } } });
  await open(store);
  const paid = await inStore(store, () => orders.registerPayment({ orderId: sold.orderId, paymentId: randomUUID() as PaymentId, amount: { amount: 89, currency: "PEN" },
    choice: { kind: "listed", paymentMethodId: store.methods.cash }, deductStockIfPartial: false }, { companyId: store.companyId, userId: store.ana }));
  expect(paid.success).toBe(true);
  expect((await read(store)).summary).toMatchObject({ salesCount: 0, cash: { expected: { amount: 50 } } });
  expect(await stored(store, shiftId)).toMatchObject({ success: false, error: { code: "SHIFT_NOT_FOUND" } });
});

test("an order from another origin never enters the shift", async () => {
  const store = await createStore();
  await open(store);
  const paid = await inStore(store, () => createConfiguredOrder({ place: { kind: "main" }, id: randomUUID() as OrderId, pricing: "automatic_discounts", items: [{ variantId: store.variantId, quantity: 3 as PositiveInteger }],
    payments: [{ paymentId: randomUUID() as PaymentId, amount: { amount: 3, currency: "PEN" }, choice: { kind: "listed", paymentMethodId: store.methods.cash }, deductStockIfPartial: false }],
    deliverImmediately: true }, { companyId: store.companyId, userId: store.ana }));
  expect(paid.success).toBe(true);
  expect((await read(store)).summary).toMatchObject({ salesCount: 0, cash: { expected: { amount: 50 } } });
});

test("earlier shifts come newest first, 20 per page", async () => {
  const store = await createStore();
  const ids: RegisterShiftId[] = [];
  for (let index = 0; index < 21; index++) {
    const shiftId = await open(store, index);
    await close(store, shiftId, index, index);
    ids.unshift(shiftId);
  }
  const page = (number: number) => inStore(store, () => cashRegister.listShifts({ page: number, branchId: null }, access(store)));
  const first = await page(1), second = await page(2);
  if (!first.success || !second.success) throw new Error("Shifts not listed");
  expect(first.data.total).toBe(21);
  expect(first.data.shifts.map((shift) => shift.id)).toEqual(ids.slice(0, 20));
  expect(second.data.shifts.map((shift) => shift.id)).toEqual(ids.slice(20));
  expect(first.data.shifts[0]).toMatchObject({ openedByName: "Ana", closedByName: "Ana", soldAmount: { amount: 0 }, difference: { amount: 0 } });
  // Only the shift the person closed last is theirs to read again.
  expect((await stored(store, ids[0]!)).success).toBe(true);
  expect(await stored(store, ids[0]!, store.rosa)).toMatchObject({ success: false, error: { code: "SHIFT_NOT_FOUND" } });
  expect(await stored(store, ids[1]!)).toMatchObject({ success: false, error: { code: "SHIFT_NOT_FOUND" } });
});

test("a company does not read another company's shifts", async () => {
  const store = await createStore(), other = await createStore();
  const shiftId = await open(store);
  await close(store, shiftId, 50, 50);
  expect(await inStore(other, () => cashRegister.readShift({ shiftId }, { ...access(other), mayReviewShifts: true }))).toMatchObject({ success: false, error: { code: "SHIFT_NOT_FOUND" } });
  expect(await inStore(other, () => cashRegister.listShifts({ page: 1, branchId: null }, access(other)))).toMatchObject({ success: true, data: { total: 0, shifts: [] } });
  expect(await close(other, shiftId, 50, 50)).toMatchObject({ success: false, error: { code: "SHIFT_NOT_FOUND" } });
});

test("an id of a closed shift is refused on opening, and a repeated opening keeps the stored amount", async () => {
  const store = await createStore();
  const shiftId = await open(store, 50);
  const again = (openingAmount: number) => inStore(store, () => cashRegister.openRegister({ shiftId, openingAmount, branchId: null }, access(store)));
  expect(await again(80)).toMatchObject({ success: true, data: { openingAmount: { amount: 50 } } });
  await close(store, shiftId, 50, 50);
  expect(await again(50)).toMatchObject({ success: false, error: { code: "SHIFT_ALREADY_CLOSED" } });
});

test("the data route answers the register through the schemas of the web", async () => {
  const store = await createStore();
  const context = new RouterContextProvider();
  context.set(privateUserContext, { permissions: permissionsOf("admin"), features: ["in_store_sales"], company: { id: store.companyId, country: "PE" }, user: { id: store.ana } } as never);
  const call = async (handler: typeof loader | typeof action, path: string, body?: unknown) => await inStore(store, async () =>
    await handler({ context, params: {}, request: new Request(`http://localhost${path}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }) } as never) as Response);
  const state = async () => registerStateSchema.parse(await (await call(loader, "/cash-register/data")).json());
  expect(await state()).toEqual({ status: "closed" });
  const shiftId = await open(store);
  await sell(store, shiftId, 89);
  const expenseId = randomUUID();
  expect(expenseResponseSchema.parse(await (await call(action, "/cash-register/data", { intent: "expense", expenseId, shiftId, amount: 15, motive: "Taxi" })).json())).toEqual({ expenseId });
  expect(await state()).toMatchObject({ status: "open", shift: { id: shiftId, openedByName: "Ana" }, summary: { cash: { expected: { amount: 124 } } } });
  const refused = await call(action, "/cash-register/data", { intent: "close", shiftId, countedAmount: 1, expectedCash: 1 });
  expect([refused.status, await refused.json()]).toEqual([409, { error: { code: "EXPECTED_CASH_CHANGED", expectedCash: { amount: 124, currency: "PEN" } } }]);
  const closed = closedShiftResponseSchema.parse(await (await call(action, "/cash-register/data", { intent: "close", shiftId, countedAmount: 120, expectedCash: 124 })).json());
  expect(closed.shift.difference).toEqual({ amount: -4, currency: "PEN" });
  expect(closedShiftResponseSchema.parse(await (await call(loader, `/cash-register/data?shiftId=${shiftId}`)).json())).toEqual(closed);
});
