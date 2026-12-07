import type { Money } from "@shared/money";

/** The amount **Confirmar pago** opens with: the received amount when it is below the balance, the balance otherwise. */
export function approvalPrefill(balance: Money, received: Money): Money {
  return received.amount < balance.amount ? received : balance;
}

/** The notice shows while the order's current total differs from the received amount. */
export function noticeVisible(total: Money, received: Money): boolean {
  return total.amount !== received.amount;
}
