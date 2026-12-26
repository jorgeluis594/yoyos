import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { lockCompanyRow } from "@core/src/shared/infrastructure/company-lock";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

type Failure = Readonly<{ code: string; message: string }>;

/** One transaction in the company's tenant that starts by locking the company; a failed result rolls everything back. */
export async function inLockedCompany<T, E extends Failure>(companyId: CompanyId, event: string, work: () => Promise<Result<T, E>>):
  Promise<Result<T, E | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(async () => {
      await lockCompanyRow(companyId);
      return work();
    }));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId, err: cause }, event);
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to save" });
  }
}
