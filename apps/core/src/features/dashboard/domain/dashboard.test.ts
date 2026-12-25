import { expect, test } from "vitest";
import type { Currency } from "@shared/money";
import { summarizeToday, type CurrencySales } from "@core/src/features/dashboard/domain/dashboard";

const money = (amount: number, currency: Currency = "PEN") => ({ amount, currency });
const sales = (currency: Currency, orders: number, total: number, received: number): CurrencySales =>
  ({ currency, orders, total: money(total, currency), received: money(received, currency) });
const today = (current: CurrencySales[], previous: CurrencySales[] = [], owed: ReturnType<typeof money>[] = [], orders = owed.length) =>
  summarizeToday({ storeCurrency: "PEN", current, previous, receivable: { orders, owed } });

test("a day without sales shows zero sold and received in the store currency and no average ticket", () => {
  expect(today([])).toMatchObject({ sold: [money(0)], soldYesterday: [money(0)], received: [money(0)], orders: 0, averageTicket: [] });
});

test("sales in two currencies give one amount per currency, the store currency first, and a single number of orders", () => {
  const result = today([sales("USD", 1, 30, 10), sales("PEN", 2, 200, 120)], [sales("USD", 1, 5, 0)], [money(8, "USD"), money(80)], 3);
  expect(result).toMatchObject({ sold: [money(200), money(30, "USD")], received: [money(120), money(10, "USD")], soldYesterday: [money(5, "USD")],
    orders: 3, receivable: { orders: 3, owed: [money(80), money(8, "USD")] } });
});

test("the average ticket divides each currency by its own orders and rounds half up to the cent", () => {
  expect(today([sales("PEN", 3, 100, 0), sales("USD", 2, 100.01, 0)]).averageTicket).toEqual([money(33.33), money(50.01, "USD")]);
});

test("a currency with only cancelled orders today gives no line", () => {
  expect(today([sales("PEN", 1, 80, 0), sales("USD", 0, 0, 0)])).toMatchObject({ sold: [money(80)], received: [money(0)], averageTicket: [money(80)], orders: 1 });
  expect(today([sales("USD", 0, 0, 0)])).toMatchObject({ sold: [money(0)], averageTicket: [] });
});

test("nothing owed gives zero in the store currency and no orders", () => {
  expect(today([]).receivable).toEqual({ orders: 0, owed: [money(0)] });
});
