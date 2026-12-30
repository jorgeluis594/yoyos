import type { PendingExpense, PendingExpenses } from "../application/register-operations";

/** Kept in memory only: an expense without an answer is not kept once the app closes. */
export function createPendingExpenses(): PendingExpenses {
  const held = new Map<string, PendingExpense>();
  return {
    get: (scope) => held.get(scope) ?? null,
    set: (scope, pending) => { held.set(scope, pending); },
    clear: (scope) => { held.delete(scope); },
  };
}
