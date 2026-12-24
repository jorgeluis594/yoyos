import type { Money } from "@shared/money";

/** Whole cents of a two-decimal amount; exact because the amounts come from `numeric(15,2)` sums. */
export const centsOf = (money: Pick<Money, "amount">): number => Math.round(money.amount * 100);

/** Integer division rounding the magnitude half up and reapplying the sign, so −14.5 becomes −15 and no floating-point division decides a figure. */
export function roundHalfUp(numerator: number, denominator: number): number {
  const magnitude = Math.floor((2 * Math.abs(numerator) + Math.abs(denominator)) / (2 * Math.abs(denominator)));
  return numerator < 0 !== denominator < 0 && magnitude !== 0 ? -magnitude : magnitude;
}

/** Sales divided by orders in cents, half up; zero without orders. */
export const averageCents = (totalCents: number, orders: number): number => (orders === 0 ? 0 : roundHalfUp(totalCents, orders));
