import { expect, test } from "vitest";
import { publicationWeeksPathStatements, publicationWeeksReadBudget } from "@core/src/features/social-publications/infrastructure/publication-weeks-read";

test("keeps maxStatements × statementTimeoutMs + maxWait within the transaction timer for the publication weeks budget", () => {
  const { maxStatements, statementTimeoutMs, maxWait, timeout } = publicationWeeksReadBudget;
  expect(maxStatements * statementTimeoutMs + maxWait).toBeLessThanOrEqual(timeout);
});

test("keeps the weeks path at least one statement under maxStatements", () => {
  expect(publicationWeeksPathStatements.weeks).toBeLessThanOrEqual(publicationWeeksReadBudget.maxStatements - 1);
});
