import { budgetedSnapshot, type ReadBudget } from "@core/src/shared/infrastructure/budgeted-snapshot";

/**
 * The budget of the publication weeks read: `maxStatements × statementTimeoutMs + maxWait` is the transaction timer
 * (8 × 1000 + 1000 = 9000), so on every path the statement limit fires before the Prisma timer. Initial values, adjustable only here.
 */
export const publicationWeeksReadBudget = { maxWait: 1000, timeout: 9000, statementTimeoutMs: 1000, maxStatements: 8 } as const satisfies ReadBudget;

/** Overhead 2 (the tenant and timeout `set_config`, `jit` off) plus 5 reads: first publication, first message, publications, new chats and sales. */
export const publicationWeeksPathStatements = { weeks: 7 } as const;

/** One repeatable-read snapshot with the budget; it logs nothing, the composition owns the `publication_weeks_read_failed` event. */
export const publicationWeeksSnapshot = budgetedSnapshot(publicationWeeksReadBudget);
