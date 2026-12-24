import type { Currency, Money } from "@shared/money";
import { averageCents, centsOf } from "@core/src/shared/domain/cents";

/** What the dashboard reads of the sales of one currency; the orders feature decides what a sale is. */
export type CurrencySales = Readonly<{ currency: Currency; orders: number; total: Money; received: Money }>;
export type Today = Readonly<{
  sold: readonly Money[]; soldYesterday: readonly Money[]; received: readonly Money[];   // never empty: without sales, zero in the store currency
  orders: number;
  averageTicket: readonly Money[];                                                       // empty without sales
  receivable: Readonly<{ orders: number; owed: readonly Money[] }>;                      // `owed` never empty; `orders` 0 when nothing is owed
}>;
export type Pending = Readonly<{ paymentsToReview: number; toDispatch: number; overdue: number; soldOut: number; lowStock: number }>;
export type Dashboard =
  | Readonly<{ kind: "first_steps"; hasProducts: boolean; catalogPublished: boolean }>
  | Readonly<{ kind: "summary"; pending: Pending; today: Today }>;

/** Amounts of different currencies are never added: one line each, the store currency first and then by code. */
export function summarizeToday(input: Readonly<{ storeCurrency: Currency; current: readonly CurrencySales[]; previous: readonly CurrencySales[];
  receivable: Readonly<{ orders: number; owed: readonly Money[] }> }>): Today {
  const { storeCurrency, receivable } = input;
  const rank = (currency: Currency) => (currency === storeCurrency ? "" : currency);
  const ordered = <T>(items: readonly T[], currencyOf: (item: T) => Currency) => [...items].sort((a, b) => rank(currencyOf(a)).localeCompare(rank(currencyOf(b))));
  // A currency with only cancelled orders comes with no order and gives no line.
  const sales = (entries: readonly CurrencySales[]) => ordered(entries.filter((entry) => entry.orders > 0), (entry) => entry.currency);
  const orZero = (amounts: readonly Money[]) => (amounts.length ? amounts : [{ amount: 0, currency: storeCurrency }]);
  const current = sales(input.current);
  return {
    sold: orZero(current.map((entry) => entry.total)),
    soldYesterday: orZero(sales(input.previous).map((entry) => entry.total)),
    received: orZero(current.map((entry) => entry.received)),
    orders: current.reduce((sum, entry) => sum + entry.orders, 0),
    averageTicket: current.map((entry) => ({ amount: averageCents(centsOf(entry.total), entry.orders) / 100, currency: entry.currency })),
    receivable: { orders: receivable.orders, owed: orZero(ordered(receivable.owed, (money) => money.currency)) },
  };
}
