import type { Currency } from "@shared/money";

/** The bills in use, from the smallest one worth offering. */
const bills: Readonly<Record<Currency, readonly number[]>> = {
  PEN: [10, 20, 50, 100, 200], USD: [5, 10, 20, 50, 100], BRL: [5, 10, 20, 50, 100, 200],
  COP: [5_000, 10_000, 20_000, 50_000, 100_000], ARS: [1_000, 2_000, 10_000, 20_000], CLP: [1_000, 2_000, 5_000, 10_000, 20_000],
};
const offered = 3;
/** 20 or 200: nobody rounds up to a multiple of them, they are only given as one bill. */
const givenAlone = (bill: number) => String(bill).startsWith("2");

/** What a customer is likely to hand over for this amount: the next round amounts and the next single bills, lowest first. */
export function quickCashAmounts(amount: number, currency: Currency): readonly number[] {
  if (amount <= 0) return [];
  const rounded = bills[currency].filter((bill) => !givenAlone(bill)).map((bill) => Math.ceil(amount / bill) * bill);
  const likely = [...rounded, ...bills[currency]].filter((value) => value > amount);
  return [...new Set(likely)].sort((a, b) => a - b).slice(0, offered);
}
