import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@core/src/features/orders/domain/order";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type DeleteExpiredScreenshotCasesInput = Readonly<{ cutoff: Date; batchSize: number }>;
export type DeleteExpiredScreenshotCasesDependencies = Readonly<{
  listCompaniesWithExpiredScreenshotCases: (cutoff: Date) => Promise<Result<readonly CompanyId[], PersistenceError>>;
  /** Own transaction per call; deletes at most `limit` cases and answers how many. */
  deleteExpiredScreenshotCases: (companyId: CompanyId, cutoff: Date, limit: number) => Promise<Result<number, PersistenceError>>;
}>;
export type DeleteExpiredScreenshotCasesOutput = Readonly<{ companies: number; deleted: number; failedCompanies: number }>;

/** Same structure as the trace retention: nothing caps the batches, a failed company is counted and retried on the next run, and only a failed listing fails the job. */
export async function deleteExpiredScreenshotCases(
  input: DeleteExpiredScreenshotCasesInput,
  dependencies: DeleteExpiredScreenshotCasesDependencies,
): Promise<Result<DeleteExpiredScreenshotCasesOutput, PersistenceError>> {
  const companies = await dependencies.listCompaniesWithExpiredScreenshotCases(input.cutoff);
  if (!companies.success) return companies;
  let deleted = 0;
  let failedCompanies = 0;
  for (const companyId of companies.data) {
    for (;;) {
      const batch = await dependencies.deleteExpiredScreenshotCases(companyId, input.cutoff, input.batchSize);
      if (!batch.success) { failedCompanies += 1; break; }
      deleted += batch.data;
      if (batch.data < input.batchSize) break;
    }
  }
  return ok({ companies: companies.data.length, deleted, failedCompanies });
}
