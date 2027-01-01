import type { Currency, Money } from "@shared/money";

/** What the text of a payment capture says. A screenshot of a wallet names no payer, so nothing here identifies the buyer. */
export type CaptureReading = Readonly<{ amount: Money | null; operationNumber: string | null; paidAt: Date | null }>;

/** How the wallets and banks of a country write a payment. Every pattern reads text already lowercased and without accents. */
export type CaptureRules = Readonly<{
  currency: Currency;
  /** Any of these says the text comes from a wallet or a bank. */
  marks: readonly RegExp[];
  /** Any of these says the operation was done, for a capture without a number. */
  finished: readonly RegExp[];
  /** Global; its first group is the number of an amount of the country's currency, thousands separated by commas. */
  amount: RegExp;
  /** Its first group is the operation number. */
  operationNumber: RegExp;
  paidAt: (text: string) => Date | null;
}>;

const comparable = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ");

const amountOf = (text: string, rules: CaptureRules): Money | null => {
  // The first amount above zero: captures also show fees of zero.
  for (const match of text.matchAll(rules.amount)) {
    const amount = Number(match[1].replace(/,/g, ""));
    if (amount > 0 && amount < 1e13) return { amount, currency: rules.currency };
  }
  return null;
};

/**
 * A payment when the text has a mark of a wallet or bank and a sign that the operation was done: an operation number, or an amount together with words
 * of a finished operation. `null` otherwise: a store flyer has a mark and a price.
 */
export function paymentCaptureOf(text: string, rules: CaptureRules): CaptureReading | null {
  const plain = comparable(text);
  if (!rules.marks.some((mark) => mark.test(plain))) return null;
  const amount = amountOf(plain, rules);
  const operationNumber = rules.operationNumber.exec(plain)?.[1]?.toUpperCase() ?? null;
  if (operationNumber === null && (amount === null || !rules.finished.some((words) => words.test(plain)))) return null;
  return { amount, operationNumber, paidAt: rules.paidAt(plain) };
}
