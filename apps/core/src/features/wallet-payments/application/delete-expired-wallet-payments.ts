import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@core/src/features/wallet-payments/domain/wallet-payment";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type DeleteExpiredWalletPaymentsInput = Readonly<{ cutoff: Date; batchSize: number }>;
export type DeleteExpiredWalletPaymentsDependencies = Readonly<{
  listCompaniesWithExpired: (cutoff: Date) => Promise<Result<readonly CompanyId[], PersistenceError>>;
  /** Own tenant transaction per call; deletes at most `limit` rows (used or not) with `occurredAt` before the cutoff and answers how many. */
  deleteExpiredBatch: (companyId: CompanyId, cutoff: Date, limit: number) => Promise<Result<number, PersistenceError>>;
}>;
export type DeleteExpiredWalletPaymentsOutput = Readonly<{ deleted: number; companies: number; failedCompanies: number }>;

/** A failed company is counted and the pass continues; only a failed listing fails the call. The caller turns `failedCompanies > 0` into a retryable job error. */
export async function deleteExpiredWalletPayments(
  input: DeleteExpiredWalletPaymentsInput,
  deps: DeleteExpiredWalletPaymentsDependencies,
): Promise<Result<DeleteExpiredWalletPaymentsOutput, PersistenceError>> {
  const companies = await deps.listCompaniesWithExpired(input.cutoff);
  if (!companies.success) return companies;
  let deleted = 0;
  let failedCompanies = 0;
  for (const companyId of companies.data) {
    for (;;) {
      const batch = await deps.deleteExpiredBatch(companyId, input.cutoff, input.batchSize);
      if (!batch.success) { failedCompanies += 1; break; }
      deleted += batch.data;
      if (batch.data < input.batchSize) break;
    }
  }
  return ok({ deleted, companies: companies.data.length, failedCompanies });
}
