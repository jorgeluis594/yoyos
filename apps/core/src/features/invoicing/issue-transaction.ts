import { err } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

/** The issue transaction of every kind of document: lock 2000 ms, statement 3000 ms. */
export async function issueTransactionOf<T, E extends AppError>(companyId: string, work: () => Promise<Result<T, E>>): Promise<Result<T, E | PersistenceUnavailable>> {
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 }));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "sale_document_store_failed", operation: "transaction_issue", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to issue the sale document" });
  }
}
