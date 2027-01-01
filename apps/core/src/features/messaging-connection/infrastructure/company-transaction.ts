import { err } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

/** A database failure while opening, timing out or committing the transaction becomes PERSISTENCE_UNAVAILABLE. */
export async function companyTransaction<T, E extends AppError>(companyId: CompanyId, work: () => Promise<Result<T, E>>): Promise<Result<T, E | PersistenceError>> {
  if (getCompanyId() !== companyId) throw new Error("Connection company differs from tenant context");
  try {
    return await withinTransaction(work);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The transaction could not be completed.", stage: "transaction" });
  }
}
