import type { Money } from "@shared/money";

/** The amount as typed, with a point or a comma; `null` when it is not zero or more with up to two decimals. */
export const amountOf = (typed: string): number | null => /^\d{1,13}([.,]\d{1,2})?$/.test(typed.trim()) ? Number(typed.trim().replace(",", ".")) : null;

/** Counted minus expected, in cents so no decimal dust shows. */
export const differenceOf = (counted: number, expected: Money): Money =>
  ({ amount: (Math.round(counted * 100) - Math.round(expected.amount * 100)) / 100, currency: expected.currency });
