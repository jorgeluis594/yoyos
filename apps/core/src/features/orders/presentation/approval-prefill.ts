import type { Money } from "@shared/money";

/** What **Aprobar** opens with for a report that carries the amount notice: the received amount when it is below the balance, the balance otherwise. */
export function approvalPrefill(balance: Money, received: Money): Money {
  return received.amount < balance.amount ? received : balance;
}
