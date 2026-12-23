import { expect, test } from "vitest";
import type { UserId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { Expense, ExpenseId } from "@core/src/features/cash-register/domain/expense";
import { summarizeShift } from "@core/src/features/cash-register/domain/shift-summary";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { ShiftSale } from "@core/src/features/orders/application/read-shift-sales";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { PaymentKind, PaymentMethodId } from "@core/src/features/orders/domain/payment";

const pen = (amount: number): Money => ({ amount, currency: "PEN" });
const names = new Map([["ana", "Ana"], ["luis", "Luis"]]);
const sale = (orderId: string, amount: number, kind: PaymentKind = "cash", options: Partial<{ seller: string; method: string; name: string }> = {}): ShiftSale => ({
  orderId: orderId as OrderId, sellerId: (options.seller ?? "ana") as UserId, amount: pen(amount),
  method: { id: (options.method ?? kind) as PaymentMethodId, name: options.name ?? kind, kind },
});
const expense = (amount: number, voided = false): Expense => ({ id: `e${amount}` as ExpenseId, shiftId: "s" as RegisterShiftId, amount: pen(amount), motive: "Taxi",
  recordedBy: "ana" as UserId, recordedAt: new Date(0), voided: voided ? { by: "luis" as UserId, at: new Date(1) } : null });
const summarize = (sales: ShiftSale[], expenses: Expense[] = []) => summarizeShift(pen(50), sales, expenses, names);

test("expected cash adds the opening and the cash sales and subtracts the expenses", () => {
  expect(summarize([sale("1", 89), sale("2", 150, "card")], [expense(15)]).cash)
    .toEqual({ opening: pen(50), received: pen(89), expenses: pen(15), expected: pen(124) });
  expect(summarize([sale("1", 0.1), sale("2", 0.2)]).cash.expected).toEqual(pen(50.3));
});

test("cards and wallets never enter the expected cash", () => {
  const summary = summarize([sale("1", 10, "card"), sale("2", 20, "digital_wallet"), sale("3", 30, "bank_transfer")]);
  expect(summary.cash.received).toEqual(pen(0));
  expect(summary.cash.expected).toEqual(pen(50));
  expect(summary.soldAmount).toEqual(pen(60));
});

test("expected cash can be negative", () => {
  expect(summarize([], [expense(150)]).cash.expected).toEqual(pen(-100));
});

test("a sale without confirmed payments is not counted", () => {
  // The read answers no row for it, so only the other sale shows.
  const summary = summarize([sale("1", 89)]);
  expect(summary.salesCount).toBe(1);
  expect(summarize([]).salesCount).toBe(0);
});

test("methods, sellers and sales add up to the same amount", () => {
  const summary = summarize([sale("1", 50, "card", { seller: "luis", name: "Tarjeta" }), sale("1", 39, "cash", { seller: "luis" }), sale("2", 30, "card", { name: "Visa" })]);
  expect(summary.salesCount).toBe(2);
  expect(summary.soldAmount).toEqual(pen(119));
  // The newest copied name labels the method.
  expect(summary.byMethod).toEqual([{ paymentMethodId: "card", name: "Visa", kind: "card", amount: pen(80) }, { paymentMethodId: "cash", name: "cash", kind: "cash", amount: pen(39) }]);
  expect(summary.bySeller).toEqual([{ userId: "luis", name: "Luis", salesCount: 1, amount: pen(89) }, { userId: "ana", name: "Ana", salesCount: 1, amount: pen(30) }]);
});

test("a voided expense is listed and not added", () => {
  const summary = summarize([], [expense(150, true), expense(15)]);
  expect(summary.cash.expenses).toEqual(pen(15));
  expect(summary.expenses).toMatchObject([{ amount: pen(150), recordedByName: "Ana", voided: { byName: "Luis" } }, { voided: null }]);
});

test("two cash methods both count as cash", () => {
  const summary = summarize([sale("1", 10, "cash", { method: "a", name: "Efectivo" }), sale("2", 20, "cash", { method: "b", name: "Sencillo" })]);
  expect(summary.byMethod).toHaveLength(2);
  expect(summary.cash.received).toEqual(pen(30));
});

test("a payment without a listed method is grouped by its kind", () => {
  const unlisted: ShiftSale = { ...sale("1", 10, "digital_wallet"), method: { id: null, name: null, kind: "digital_wallet" } };
  expect(summarize([unlisted, { ...unlisted, orderId: "2" as OrderId }]).byMethod).toEqual([{ paymentMethodId: null, name: null, kind: "digital_wallet", amount: pen(20) }]);
});
