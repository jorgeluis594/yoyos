import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure, transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { DiscountError } from "@core/src/features/discounts/domain/discount";

const failed = (operation: string, cause: unknown) => {
  log.error({ event: "unable_to_save_discount", companyId: getCompanyId(), operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_discount");
  return err<DiscountError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the discount" });
};

/** A short tenant transaction; a failed or timed out statement becomes PERSISTENCE_UNAVAILABLE. */
export async function discountTransaction<T>(operation: string, work: () => Promise<Result<T, DiscountError>>): Promise<Result<T, DiscountError>> {
  try {
    return await withinTransaction(work, { lockTimeoutMs: 3000 });
  } catch (cause) {
    if (!isPersistenceFailure(cause) && !transactionFailureStage(cause)) throw cause;
    return failed(operation, cause);
  }
}

export async function discountQuery<T>(operation: string, query: () => Promise<T>): Promise<Result<T, DiscountError>> {
  try {
    return ok(await query());
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    if (/^(write|switch|lock)_/.test(operation)) return failed(operation, cause);
    log.error({ event: "unable_to_read_discounts", companyId: getCompanyId(), operation, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_discounts");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read discounts" });
  }
}

export function invalidStored(operation: string): Result<never, DiscountError> {
  log.error({ event: "unable_to_read_discounts", companyId: getCompanyId(), operation, errorCode: "INVALID_STORED_DATA" }, "unable_to_read_discounts");
  return err({ code: "INVALID_STORED_DATA", message: "Unable to read discounts" });
}

/**
 * One lock per discount, held until the transaction ends. Unlike a row lock it also holds back two creations of the same id,
 * which have no row yet.
 */
export async function lockKey(key: string): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`discount:${getCompanyId()}:${key}`}, 0))`);
}
