import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { SealedToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

/** The only read of the sealed token column: the Factpro gateway opens it per call, right before the request. */
export async function findSealedToken(companyId: string): Promise<Result<SealedToken | null, PersistenceUnavailable>> {
  try {
    const row = await prisma.fiscalProfile.findUnique({ where: { companyId }, select: { providerToken: true } });
    return ok(row?.providerToken ? new Uint8Array(row.providerToken) as SealedToken : null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "fiscal_profile_save_failed", operation: "find_token", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "fiscal_profile_save_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the connection token" });
  }
}
