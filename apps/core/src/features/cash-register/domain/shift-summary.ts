import type { UserId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { ShiftSale } from "@core/src/features/orders/domain/shift-sale";
import type { PaymentKind, PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { Expense, ExpenseId } from "@core/src/features/cash-register/domain/expense";

/** An amount of the drawer that may be below zero: expected cash and the difference. */
export type SignedMoney = Money;

export type ExpenseWithNames = Readonly<{
  id: ExpenseId; amount: Money; motive: string; recordedByName: string; recordedAt: Date; voided: Readonly<{ byName: string; at: Date }> | null;
}>;

export type ShiftSummary = Readonly<{
  salesCount: number;
  soldAmount: Money;
  byMethod: readonly Readonly<{ paymentMethodId: PaymentMethodId | null; name: string | null; kind: PaymentKind; amount: Money }>[];
  cash: Readonly<{ opening: Money; received: Money; expenses: Money; expected: SignedMoney }>;
  expenses: readonly ExpenseWithNames[];
  bySeller: readonly Readonly<{ userId: UserId; name: string; salesCount: number; amount: Money }>[];
}>;

/** The people whose name the summary of these sales and expenses shows. */
export const peopleOfSummary = (sales: readonly ShiftSale[], expenses: readonly Expense[]): readonly UserId[] =>
  [...new Set([...sales.map((sale) => sale.sellerId), ...expenses.flatMap((expense) => [expense.recordedBy, ...(expense.voided ? [expense.voided.by] : [])])])];

const cents = (money: Money) => Math.round(money.amount * 100);
const total = (amounts: readonly Money[]) => amounts.reduce((sum, money) => sum + cents(money), 0);

/**
 * The only place that adds up a shift. A sale without confirmed payments has no rows and is not counted; a voided expense is listed and not
 * added. Methods are grouped by id (or by kind when there is none) and take the name of their newest row. `names` has every id of
 * `peopleOfSummary`.
 */
export function summarizeShift(opening: Money, sales: readonly ShiftSale[], expenses: readonly Expense[], names: ReadonlyMap<string, string>): ShiftSummary {
  const money = (amount: number): Money => ({ amount: amount / 100, currency: opening.currency });
  const name = (id: UserId) => names.get(id) ?? "";
  const byMethod = [...Map.groupBy(sales, (sale) => sale.method.id ?? `kind:${sale.method.kind}`).values()].map((rows) => {
    const newest = rows[rows.length - 1]!.method;
    return { paymentMethodId: newest.id, name: newest.name, kind: newest.kind, amount: money(total(rows.map((row) => row.amount))) };
  });
  const bySeller = [...Map.groupBy(sales, (sale) => sale.sellerId)].map(([userId, rows]) =>
    ({ userId, name: name(userId), salesCount: new Set(rows.map((row) => row.orderId)).size, amount: money(total(rows.map((row) => row.amount))) }));
  const received = total(sales.filter((sale) => sale.method.kind === "cash").map((sale) => sale.amount));
  const spent = total(expenses.filter((expense) => !expense.voided).map((expense) => expense.amount));
  return {
    salesCount: new Set(sales.map((sale) => sale.orderId)).size,
    soldAmount: money(total(sales.map((sale) => sale.amount))),
    byMethod,
    cash: { opening, received: money(received), expenses: money(spent), expected: money(cents(opening) + received - spent) },
    expenses: expenses.map((expense) => ({ id: expense.id, amount: expense.amount, motive: expense.motive, recordedByName: name(expense.recordedBy), recordedAt: expense.recordedAt,
      voided: expense.voided ? { byName: name(expense.voided.by), at: expense.voided.at } : null })),
    bySeller,
  };
}
